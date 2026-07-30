import type { Context } from "../context";
import { createEdge } from "../edges";
import { UserError } from "../errors";
import type { Db } from "../sqlite";

type Candidate = { src: string; dst: string; score: number; reason: string };

/**
 * The corpus both candidate generators measure frequency against: live
 * non-chunk nodes. Chunk titles are mechanically near-identical siblings
 * and their `part_of` edges already bind the family, so counting them
 * would inflate the corpus without adding a document anyone searches for.
 */
type Corpus = {
  nodes: { id: string; title: string }[];
  /**
   * A tag or title term on more than this many documents is corpus
   * structure, not a similarity signal (T13.8) — and the source of the
   * quadratic blowup: a tag on n nodes proposes n(n-1)/2 pairs. Defined
   * once here so the two generators cannot drift apart.
   */
  dfCeiling: number;
};

function loadCorpus(db: Db): Corpus {
  const nodes = db.all(
    `SELECT id, title FROM nodes
     WHERE deleted_at IS NULL AND kind != 'chunk' ORDER BY id`
  ) as { id: string; title: string }[];
  return { nodes, dfCeiling: Math.max(20, Math.ceil(nodes.length / 10)) };
}

/**
 * Inverse document frequency of a shared tag, normalized so the rarest
 * possible one — held by exactly the two nodes in the pair — weighs 1 and
 * one held by the whole corpus weighs 0. Two nodes sharing `topic/k0rdent`
 * are telling you something; two sharing `topic/ai` in an AI corpus are not.
 */
function tagWeight(df: number, corpusSize: number): number {
  if (corpusSize <= 2) return 1;
  const w = Math.log(corpusSize / df) / Math.log(corpusSize / 2);
  return Math.min(1, Math.max(0, w));
}

/**
 * Tag overlap between live nodes. A tag over the document-frequency ceiling
 * is skipped outright — a namespace like `author/*` or `format/*` is corpus
 * structure whose pairs the graph already encodes through the shared
 * neighbour, and left unchecked it fills the whole review queue. Under the
 * ceiling, score accumulates by inverse frequency, so a rare shared tag
 * outranks a common one instead of every overlap saturating at 3.
 */
function sharedTagCandidates(db: Db, corpus: Corpus): Candidate[] {
  const rows = db.all(
    `WITH live_tags AS (
       SELECT t.node_id, t.tag FROM tags t
       JOIN nodes n ON n.id = t.node_id AND n.deleted_at IS NULL
     ),
     tag_df AS (
       SELECT tag, COUNT(*) AS df FROM live_tags
       GROUP BY tag HAVING COUNT(*) <= ?
     )
     SELECT t1.node_id AS src, t2.node_id AS dst, t1.tag AS tag, d.df AS df
     FROM live_tags t1
     JOIN live_tags t2 ON t2.tag = t1.tag AND t1.node_id < t2.node_id
     JOIN tag_df d ON d.tag = t1.tag
     ORDER BY t1.node_id, t2.node_id, d.df, t1.tag`,
    corpus.dfCeiling
  );

  // rows arrive rarest-tag-first within a pair, so the first one names it
  const byPair = new Map<string, Candidate>();
  for (const r of rows) {
    const src = r.src as string;
    const dst = r.dst as string;
    const key = `${src}|${dst}`;
    const weight = tagWeight(r.df as number, corpus.nodes.length);
    const seen = byPair.get(key);
    if (seen) seen.score = Math.min(1.0, seen.score + 0.4 * weight);
    else
      byPair.set(key, {
        src,
        dst,
        score: Math.min(1.0, 0.4 * weight),
        reason: `shared-tags:${r.tag as string}`,
      });
  }
  return [...byPair.values()];
}

/**
 * FTS more-like-this (SPEC §5.1): a node's title terms as the query. A
 * pair becomes a candidate when ≥ 2 distinct terms land — one shared
 * common word is not similarity. Chunks are excluded: sibling titles are
 * mechanically near-identical, and their `part_of` edges already bind
 * the family.
 */
function ftsSimilarityCandidates(db: Db, corpus: Corpus): Candidate[] {
  // invert to one FTS probe per DISTINCT term (#19): hot terms shared by
  // many titles previously re-ran the same query once per anchor
  const anchorsByTerm = new Map<string, string[]>();
  for (const n of corpus.nodes) {
    const terms = new Set(
      (n.title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).slice(0, 12)
    );
    for (const term of terms) {
      const anchors = anchorsByTerm.get(term) ?? [];
      anchors.push(n.id);
      anchorsByTerm.set(term, anchors);
    }
  }

  const dfCeiling = corpus.dfCeiling;
  const termsByPair = new Map<string, Set<string>>();
  for (const [term, anchors] of anchorsByTerm) {
    const matches = db.all(
      `SELECT n2.id FROM nodes_fts
       JOIN nodes n2 ON n2.id = nodes_fts.node_id
       WHERE nodes_fts MATCH ? AND n2.deleted_at IS NULL AND n2.kind != 'chunk'
       LIMIT ?`,
      `"${term}"`,
      dfCeiling + 1
    );
    if (matches.length > dfCeiling) continue;
    for (const anchor of anchors) {
      for (const m of matches) {
        if (m.id === anchor) continue;
        const [src, dst] =
          anchor < (m.id as string) ? [anchor, m.id] : [m.id, anchor];
        const key = `${src}|${dst}`;
        if (!termsByPair.has(key)) termsByPair.set(key, new Set());
        termsByPair.get(key)!.add(term);
      }
    }
  }
  return [...termsByPair]
    .filter(([, terms]) => terms.size >= 2)
    .map(([key, terms]) => {
      const [src, dst] = key.split("|") as [string, string];
      return {
        src,
        dst,
        score: Math.min(1.0, 0.25 * terms.size),
        reason: "fts-similarity",
      };
    });
}

/** Pairs already connected by any edge (either direction) are not candidates. */
function hasEdge(db: Db, a: string, b: string): boolean {
  return (
    db.get(
      `SELECT 1 AS x FROM edges
       WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)`,
      a,
      b,
      b,
      a
    ) !== undefined
  );
}

export function suggestCommand(db: Db, ctx: Context, limit?: number): unknown {
  const corpus = loadCorpus(db);
  const candidates = [
    ...sharedTagCandidates(db, corpus),
    ...ftsSimilarityCandidates(db, corpus),
  ];

  candidates.sort((a, b) => b.score - a.score);
  const now = ctx.clock().toISOString();
  let created = 0;
  for (const c of candidates) {
    if (limit !== undefined && created >= limit) break;
    if (hasEdge(db, c.src, c.dst)) continue;
    const existing = db.get(
      "SELECT 1 AS x FROM link_suggestions WHERE src = ? AND dst = ?",
      c.src,
      c.dst
    );
    if (existing) continue; // pending stays, accepted done, rejected never again
    db.run(
      `INSERT INTO link_suggestions (src, dst, score, reason, status, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
      c.src,
      c.dst,
      c.score,
      c.reason,
      now
    );
    created++;
  }

  const pending = db.get(
    "SELECT COUNT(*) AS n FROM link_suggestions WHERE status = 'pending'"
  )!.n as number;
  return { created, pending };
}

export function suggestReviewCommand(db: Db, limit?: number): unknown {
  return db.all(
    `SELECT src, dst, score, reason, created_at FROM link_suggestions
     WHERE status = 'pending'
     ORDER BY score DESC, src, dst
     LIMIT ?`,
    limit ?? -1
  );
}

/** Suggestions are direction-free: the stored row is canonical src < dst. */
function loadSuggestion(db: Db, a: string, b: string) {
  const [src, dst] = a < b ? [a, b] : [b, a];
  const row = db.get(
    "SELECT * FROM link_suggestions WHERE src = ? AND dst = ?",
    src,
    dst
  );
  if (!row) {
    throw new UserError("NOT_FOUND", `no suggestion for pair ${src} / ${dst}`);
  }
  return { src, dst };
}

export function suggestAcceptCommand(
  db: Db,
  ctx: Context,
  a: string,
  b: string
): unknown {
  const { src, dst } = loadSuggestion(db, a, b);
  db.exec("BEGIN");
  try {
    // an edge that appeared since the suggestion keeps its origin (silent
    // no-op, same rule as wikilinks — SPEC §5.1)
    const { existed: _, ...edge } = createEdge(
      db,
      ctx,
      { src, dst, rel: "relates_to", weight: 1.0, origin: "suggested" },
      { ifDuplicate: "keep" }
    );
    db.run(
      "UPDATE link_suggestions SET status = 'accepted' WHERE src = ? AND dst = ?",
      src,
      dst
    );
    db.exec("COMMIT");
    return { src, dst, status: "accepted", edge };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function suggestRejectCommand(db: Db, a: string, b: string): unknown {
  const { src, dst } = loadSuggestion(db, a, b);
  db.run(
    "UPDATE link_suggestions SET status = 'rejected' WHERE src = ? AND dst = ?",
    src,
    dst
  );
  return { src, dst, status: "rejected" };
}
