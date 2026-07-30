import { UserError } from "./errors";
import type { Db } from "./sqlite";

export type NodeRow = Record<string, unknown>;

/** Any id not present in nodes is NOT_FOUND (ids are opaque, SPEC §2). */
export function loadNode(db: Db, id: string): NodeRow {
  const row = db.get("SELECT * FROM nodes WHERE id = ?", id);
  if (!row) throw new UserError("NOT_FOUND", `no node "${id}"`);
  return row;
}

/** Mutations require a live node: deleted = gone except get/restore (SPEC §3.1). */
export function loadLiveNode(db: Db, id: string): NodeRow {
  const row = loadNode(db, id);
  if (row.deleted_at !== null) {
    throw new UserError("NOT_FOUND", `node "${id}" is deleted`);
  }
  return row;
}

/**
 * The identity lookup behind `add --dedupe-key` (defect 07): one live node
 * per (kind, dedupe_key), or nothing.
 *
 * A key held by a soft-deleted node is a hard stop rather than either
 * alternative — silently resurrecting a node the user deleted hides the
 * delete, and minting a second node holding the same key makes the store
 * ambiguous about what that key names. The caller restores or re-keys, and
 * says which it meant.
 */
export function findLiveByDedupeKey(
  db: Db,
  kind: string,
  key: string
): NodeRow | undefined {
  const row = db.get(
    "SELECT * FROM nodes WHERE kind = ? AND dedupe_key = ?",
    kind,
    key
  );
  if (!row) return undefined;
  if (row.deleted_at !== null) {
    throw new UserError(
      "NOT_FOUND",
      `dedupe key "${key}" belongs to deleted node ${row.id as string} — restore it first, or use a different key`
    );
  }
  return row;
}

export function nodeTags(db: Db, id: string): string[] {
  return db
    .all("SELECT tag FROM tags WHERE node_id = ? ORDER BY rowid", id)
    .map((r) => r.tag as string);
}

/** Canonical node object (TDD §2.2). */
export function nodeResponse(
  row: NodeRow,
  tags: string[]
): Record<string, unknown> {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body_length: (row.body as string).length,
    payload: JSON.parse(row.payload as string),
    status: row.status,
    tags,
    // exposed everywhere a node is returned so a caller can verify identity
    // from `mem get` rather than keeping its own url → id ledger (defect 07)
    dedupe_key: row.dedupe_key ?? null,
    occurred_at: row.occurred_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
  };
}
