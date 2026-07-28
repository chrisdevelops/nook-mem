import { createSourceChunks } from "../chunks";
import type { Config } from "../config";
import type { Context } from "../context";
import { createEdge } from "../edges";
import { UserError } from "../errors";
import { ftsUpsert } from "../fts";
import { KINDS } from "../kinds";
import { nodeResponse } from "../nodes";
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
};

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

  const id = ctx.generateId();
  const now = ctx.clock().toISOString();
  const body = args.body ?? "";
  const payload = JSON.stringify(payloadValue);

  db.exec("BEGIN");
  try {
    db.run(
      `INSERT INTO nodes (id, kind, title, body, payload, status, occurred_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      args.kind,
      args.title,
      body,
      payload,
      status,
      occurredAt,
      now,
      now
    );
    for (const tag of args.tags) {
      db.run("INSERT INTO tags (node_id, tag) VALUES (?, ?)", id, tag);
    }
    // links inside the same transaction: a bad link aborts the whole add (T5.6)
    const linksCreated = args.links.map((l) => {
      createEdge(db, ctx, {
        src: id,
        dst: l.dst,
        rel: l.rel,
        origin: "direct",
      });
      return { dst: l.dst, rel: l.rel };
    });
    const wiki = applyWikilinks(db, ctx, id, body);
    ftsUpsert(db, { id, title: args.title, body }, args.tags);
    const chunksCreated =
      args.kind === "source"
        ? createSourceChunks(
            db,
            ctx,
            { id, title: args.title, body },
            config.get("chunk.budget_tokens") as number
          )
        : 0;
    db.exec("COMMIT");

    const row = db.get("SELECT * FROM nodes WHERE id = ?", id)!;
    return {
      ...nodeResponse(row, args.tags),
      links_created: [...linksCreated, ...wiki.created],
      unresolved_links: wiki.unresolved,
      chunks_created: chunksCreated,
    };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
