import { createSourceChunks, rebuildSourceChunks } from "../chunks";
import type { Config } from "../config";
import type { Context } from "../context";
import { createEdge } from "../edges";
import { UserError } from "../errors";
import { ftsUpsert } from "../fts";
import { KINDS } from "../kinds";
import { findLiveByDedupeKey, nodeResponse, nodeTags } from "../nodes";
import type { Db } from "../sqlite";
import { parsePayload, validatePayload, validateStatus } from "../validate";
import { applyWikilinks } from "../wikilinks";

export type AddArgs = {
  kind: string;
  title: string;
  body?: string;
  payload?: string;
  tags: string[];
  links: { dst: string; rel: string }[];
  status?: string;
  occurredAt?: string;
  dedupeKey?: string;
};

/**
 * Tags are the complete set on the upsert path, not an addition: an upsert
 * that could only add tags could never drop one the caller removed, so the
 * store would drift from the system of record it is mirroring. This is the
 * distinguishing behavior versus `mem tag` / `mem untag`, which stay additive.
 */
function reconcileTags(db: Db, id: string, tags: string[]): void {
  db.run(
    `DELETE FROM tags WHERE node_id = ?
     AND tag NOT IN (SELECT value FROM json_each(?))`,
    id,
    JSON.stringify(tags)
  );
  for (const tag of tags) {
    db.run("INSERT OR IGNORE INTO tags (node_id, tag) VALUES (?, ?)", id, tag);
  }
}

export function addCommand(
  db: Db,
  ctx: Context,
  config: Config,
  args: AddArgs
): unknown {
  const def = KINDS[args.kind];
  if (!def) throw new UserError("UNKNOWN_KIND", `unknown kind "${args.kind}"`);

  if (args.status !== undefined) validateStatus(args.kind, args.status);
  const status = args.status ?? def.defaultStatus;

  const payloadValue = parsePayload(args.payload);
  validatePayload(args.kind, payloadValue);

  // Mirror invariant (SPEC §3.1): occurred_at = payload time field, no second knob
  let occurredAt = args.occurredAt ?? null;
  if (def.occurredAtSource) {
    if (args.occurredAt !== undefined) {
      throw new UserError(
        "INVALID_ARGS",
        `${args.kind}s derive occurred_at from ${def.occurredAtSource}; --occurred-at is not allowed`
      );
    }
    occurredAt =
      ((payloadValue as Record<string, unknown>)[def.occurredAtSource] as
        | string
        | undefined) ?? null;
  }

  // --dedupe-key turns add into an upsert (defect 07): the caller names the
  // node's identity, so re-running an ingest converges instead of appending.
  // Without the flag this is undefined and nothing below changes behavior.
  const existing =
    args.dedupeKey === undefined
      ? undefined
      : findLiveByDedupeKey(db, args.kind, args.dedupeKey);

  const id = (existing?.id as string | undefined) ?? ctx.generateId();
  const now = ctx.clock().toISOString();
  const body = args.body ?? "";
  const payload = JSON.stringify(payloadValue);

  db.exec("BEGIN");
  try {
    if (existing === undefined) {
      db.run(
        `INSERT INTO nodes (id, kind, title, body, payload, status, occurred_at, dedupe_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        args.kind,
        args.title,
        body,
        payload,
        status,
        occurredAt,
        args.dedupeKey ?? null,
        now,
        now
      );
      for (const tag of args.tags) {
        db.run("INSERT INTO tags (node_id, tag) VALUES (?, ?)", id, tag);
      }
    } else {
      // a full replace, not a merge: the input is the whole node. `update`
      // takes --payload-merge because it patches; an upsert states the
      // finished state, so an omitted payload field is a removed field.
      db.run(
        `UPDATE nodes SET title = ?, body = ?, payload = ?, status = ?, occurred_at = ?, updated_at = ?
         WHERE id = ?`,
        args.title,
        body,
        payload,
        status,
        occurredAt,
        now,
        id
      );
      reconcileTags(db, id, args.tags);
    }

    // links inside the same transaction: a bad link aborts the whole add (T5.6).
    // Links are additive even on the upsert path — an edge a *different* agent
    // added is not the caller's to remove — so a repeat of an unchanged --link
    // is a no-op rather than DUPLICATE_EDGE, which would fail every re-sync.
    const linksCreated: { dst: string; rel: string }[] = [];
    for (const l of args.links) {
      const edge = createEdge(
        db,
        ctx,
        { src: id, dst: l.dst, rel: l.rel, origin: "direct" },
        existing === undefined ? undefined : { ifDuplicate: "keep" }
      );
      if (!edge.existed) linksCreated.push({ dst: l.dst, rel: l.rel });
    }
    const wiki = applyWikilinks(db, ctx, id, body);
    const tags = nodeTags(db, id);
    ftsUpsert(db, { id, title: args.title, body }, tags);

    // An unchanged body must not churn the chunk layer: re-syncing a corpus
    // reassigns no chunk ids for the sources that did not move (report 03).
    const budget = config.get("chunk.budget_tokens") as number;
    const source = { id, title: args.title, body };
    const chunks =
      args.kind !== "source"
        ? { created: 0, removed: 0 }
        : existing === undefined
          ? { created: createSourceChunks(db, ctx, source, budget), removed: 0 }
          : body === (existing.body as string)
            ? { created: 0, removed: 0 }
            : rebuildSourceChunks(db, ctx, source, budget);
    db.exec("COMMIT");

    const row = db.get("SELECT * FROM nodes WHERE id = ?", id)!;
    const res: Record<string, unknown> = {
      ...nodeResponse(row, tags),
      links_created: [...linksCreated, ...wiki.created],
      unresolved_links: wiki.unresolved,
      chunks_created: chunks.created,
    };
    // the upsert report only appears when the caller asked for one, so a
    // plain `add` response is byte-for-byte what it always was
    if (args.dedupeKey !== undefined) {
      res.upserted = existing !== undefined;
      res.chunks_removed = chunks.removed;
    }
    return res;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
