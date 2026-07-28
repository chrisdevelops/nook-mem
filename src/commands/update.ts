import { rebuildSourceChunks } from "../chunks";
import type { Config } from "../config";
import type { Context } from "../context";
import { UserError } from "../errors";
import { ftsUpsert } from "../fts";
import { KINDS } from "../kinds";
import { loadLiveNode, nodeResponse, nodeTags } from "../nodes";
import type { Db } from "../sqlite";
import { parsePayload, validatePayload, validateStatus } from "../validate";
import { applyWikilinks } from "../wikilinks";

export type UpdateArgs = {
  title?: string;
  body?: string;
  payloadMerge?: string;
  status?: string;
  occurredAt?: string;
};

/** RFC 7386 shallow merge: null deletes the key (SPEC §6). */
function mergePatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const out = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

export function updateCommand(
  db: Db,
  ctx: Context,
  config: Config,
  id: string,
  args: UpdateArgs
): unknown {
  const row = loadLiveNode(db, id);
  const def = KINDS[row.kind as string];
  // a stored kind missing from the registry is a system invariant breach
  if (!def) throw new Error(`unregistered kind "${row.kind}" in database`);

  if (args.status !== undefined) {
    validateStatus(row.kind as string, args.status);
  }

  if (def.occurredAtSource && args.occurredAt !== undefined) {
    throw new UserError(
      "INVALID_ARGS",
      `${row.kind}s derive occurred_at from ${def.occurredAtSource}; --occurred-at is not allowed`
    );
  }

  let payload = row.payload as string;
  if (args.payloadMerge !== undefined) {
    const patch = parsePayload(args.payloadMerge);
    if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
      throw new UserError("INVALID_ARGS", "--payload-merge must be an object");
    }
    const merged = mergePatch(
      JSON.parse(payload),
      patch as Record<string, unknown>
    );
    validatePayload(row.kind as string, merged); // whole-schema revalidation (T6.5)
    payload = JSON.stringify(merged);
  }

  const title = args.title ?? (row.title as string);
  const body = args.body ?? (row.body as string);
  const now = ctx.clock().toISOString();

  // only `source` auto-chunks, and only a body that actually changed
  // rebuilds the layer; the counters are reported whenever the caller
  // passed --body, so "0 removed, 0 created" reads as a confirmed no-op
  const chunksReported = row.kind === "source" && args.body !== undefined;
  const rechunk = chunksReported && body !== (row.body as string);

  // Mirror invariant re-fires on any write that changes the source field
  let occurredAt = args.occurredAt ?? (row.occurred_at as string | null);
  if (def.occurredAtSource) {
    occurredAt =
      ((JSON.parse(payload) as Record<string, unknown>)[
        def.occurredAtSource
      ] as string | undefined) ?? null;
  }

  db.exec("BEGIN");
  try {
    db.run(
      `UPDATE nodes SET title = ?, body = ?, payload = ?, status = ?, occurred_at = ?, updated_at = ?
       WHERE id = ?`,
      title,
      body,
      payload,
      args.status ?? (row.status as string | null),
      occurredAt,
      now,
      id
    );
    ftsUpsert(db, { id, title, body }, nodeTags(db, id)); // T4.2 re-index

    // body change re-resolves wikilinks, diffed origin-scoped (SPEC §5.1)
    const wiki =
      args.body === undefined ? undefined : applyWikilinks(db, ctx, id, body);

    // …and rebuilds the chunk layer, which otherwise keeps answering
    // queries with text the source no longer contains. An unchanged body
    // is a no-op: re-syncing every source must not churn every chunk id.
    const chunks = rechunk
      ? rebuildSourceChunks(
          db,
          ctx,
          { id, title, body },
          config.get("chunk.budget_tokens") as number
        )
      : undefined;
    db.exec("COMMIT");

    const updated = db.get("SELECT * FROM nodes WHERE id = ?", id)!;
    let res = nodeResponse(updated, nodeTags(db, id));
    if (wiki !== undefined) {
      res = { ...res, unresolved_links: wiki.unresolved };
    }
    if (chunksReported) {
      res = {
        ...res,
        chunks_created: chunks?.created ?? 0,
        chunks_removed: chunks?.removed ?? 0,
      };
    }
    return res;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
