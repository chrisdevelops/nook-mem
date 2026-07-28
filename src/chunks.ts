import { chunkTranscript } from "./chunker";
import type { Context } from "./context";
import { createEdge } from "./edges";
import { ftsUpsert } from "./fts";
import { nodeTags } from "./nodes";
import type { Db } from "./sqlite";

/**
 * The chunk layer of a source, owned end to end in one place.
 *
 * Chunks are CLI-created when a source body is ingested (CONTEXT.md), so
 * the CLI also owns rebuilding them when that body changes and reclaiming
 * them when the source goes away — nothing else in the system ever will.
 * add/update/delete each call in here rather than reimplementing, so the
 * three cannot drift apart again.
 *
 * The cascade follows `part_of` **and** `kind = 'chunk'`: a blanket
 * part_of cascade would be wrong, because a user-authored `note part_of
 * idea` is filing, not ownership, and deleting the idea must not take the
 * notes with it.
 */

const CHUNK_CHILDREN = `SELECT n.id, n.title, n.body, n.deleted_at
   FROM edges e JOIN nodes n ON n.id = e.src
   WHERE e.dst = ? AND e.rel = 'part_of' AND n.kind = 'chunk'
   ORDER BY n.id`;

type ChunkRow = {
  id: string;
  title: string;
  body: string;
  deleted_at: string | null;
};

function chunkChildren(db: Db, sourceId: string): ChunkRow[] {
  return db.all(CHUNK_CHILDREN, sourceId) as ChunkRow[];
}

/**
 * Auto-chunk a long source (SPEC §4.1): chunk nodes titled
 * "<source title> (n/total)", part_of edges back, source keeps full body.
 * A body within budget stays unchunked — chunkTranscript guarantees every
 * piece is within budget, so one piece back means "no split needed".
 */
export function createSourceChunks(
  db: Db,
  ctx: Context,
  source: { id: string; title: string; body: string },
  budget: number
): number {
  const pieces = chunkTranscript(source.body, budget);
  if (pieces.length <= 1) return 0;
  for (const piece of pieces) {
    const chunkId = ctx.generateId();
    const now = ctx.clock().toISOString();
    const title = `${source.title} (${piece.position}/${pieces.length})`;
    db.run(
      `INSERT INTO nodes (id, kind, title, body, payload, status, occurred_at, created_at, updated_at)
       VALUES (?, 'chunk', ?, ?, ?, NULL, NULL, ?, ?)`,
      chunkId,
      title,
      piece.text,
      JSON.stringify({ position: piece.position }),
      now,
      now
    );
    createEdge(db, ctx, {
      src: chunkId,
      dst: source.id,
      rel: "part_of",
      origin: "direct",
    });
    ftsUpsert(db, { id: chunkId, title, body: piece.text }, []);
  }
  return pieces.length;
}

/**
 * Hard-delete a source's chunk layer, purge-style. Chunk ids are not stable
 * across a rebuild: any edge pointing at a chunk (an insight linked
 * `derived_from` a specific segment, say) goes with it and the caller must
 * re-link. Chunks are a derived index, not a citation anchor.
 */
export function removeSourceChunks(db: Db, sourceId: string): number {
  const children = chunkChildren(db, sourceId);
  for (const { id } of children) {
    db.run("DELETE FROM edges WHERE src = ? OR dst = ?", id, id);
    db.run("DELETE FROM tags WHERE node_id = ?", id);
    db.run("DELETE FROM link_suggestions WHERE src = ? OR dst = ?", id, id);
    db.run("DELETE FROM nodes_fts WHERE node_id = ?", id);
    db.run("DELETE FROM nodes WHERE id = ?", id);
  }
  return children.length;
}

/**
 * Replace the chunk layer after a body change. Callers must skip this when
 * the body is unchanged: rebuilding reassigns every chunk id for no gain.
 */
export function rebuildSourceChunks(
  db: Db,
  ctx: Context,
  source: { id: string; title: string; body: string },
  budget: number
): { created: number; removed: number } {
  const removed = removeSourceChunks(db, source.id);
  return { created: createSourceChunks(db, ctx, source, budget), removed };
}

/**
 * Soft-delete the live chunks of a deleted source, sharing its timestamp so
 * restore can identify exactly the family it took down.
 */
export function cascadeDeleteChunks(
  db: Db,
  sourceId: string,
  deletedAt: string
): void {
  for (const child of chunkChildren(db, sourceId)) {
    if (child.deleted_at !== null) continue; // already deleted on its own
    db.run(
      "UPDATE nodes SET deleted_at = ?, updated_at = ? WHERE id = ?",
      deletedAt,
      deletedAt,
      child.id
    );
    db.run("DELETE FROM nodes_fts WHERE node_id = ?", child.id);
  }
}

/**
 * Exact inverse of the delete cascade: only chunks carrying the source's own
 * deleted_at come back, so a chunk deleted separately beforehand stays
 * deleted.
 */
export function cascadeRestoreChunks(
  db: Db,
  ctx: Context,
  sourceId: string,
  deletedAt: string
): void {
  const now = ctx.clock().toISOString();
  for (const child of chunkChildren(db, sourceId)) {
    if (child.deleted_at !== deletedAt) continue;
    db.run(
      "UPDATE nodes SET deleted_at = NULL, updated_at = ? WHERE id = ?",
      now,
      child.id
    );
    ftsUpsert(
      db,
      { id: child.id, title: child.title, body: child.body },
      nodeTags(db, child.id)
    );
  }
}
