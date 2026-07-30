import { describe, expect, it } from "vitest";
import { runCommand } from "./run-command";
import { openDatabase } from "./sqlite";
import { makeTestContext, testId } from "./testing";
import type { Context } from "./context";

/**
 * `mem add --dedupe-key` — the idempotent upsert path (defect 07). The
 * premise: a caller whose system of record lives outside mem must be able to
 * re-run its ingest without doubling the graph.
 */

const KEY = "https://www.youtube.com/watch?v=7xTGNNLPyMI";

const json = (out: string) => JSON.parse(out);

async function add(ctx: Context, args: string[]) {
  const res = await runCommand(["add", ...args], ctx);
  if (res.exitCode !== 0) throw new Error(`add failed: ${res.stderr}`);
  return json(res.stdout);
}

function nodeCount(ctx: Context, kind?: string): number {
  const db = openDatabase(ctx.dbPath);
  const row =
    kind === undefined
      ? db.get("SELECT COUNT(*) AS n FROM nodes")
      : db.get("SELECT COUNT(*) AS n FROM nodes WHERE kind = ?", kind);
  db.close();
  return row!.n as number;
}

describe("defect 07 — add --dedupe-key (idempotent upsert)", () => {
  it("a second add with the same key and kind upserts the first node", async () => {
    const ctx = makeTestContext();

    const first = await add(ctx, [
      "source",
      "--title",
      "Deep Dive into LLMs",
      "--payload",
      '{"source_type":"youtube"}',
      "--dedupe-key",
      KEY,
    ]);
    expect(first).toMatchObject({
      id: testId(1),
      dedupe_key: KEY,
      upserted: false,
      chunks_created: 0,
      chunks_removed: 0,
    });

    const second = await add(ctx, [
      "source",
      "--title",
      "Deep Dive into LLMs",
      "--payload",
      '{"source_type":"youtube"}',
      "--dedupe-key",
      KEY,
    ]);

    expect(second.id).toBe(first.id);
    expect(second.upserted).toBe(true);
    expect(nodeCount(ctx)).toBe(1);
  });

  it("the upsert replaces title, body, payload and occurred_at wholly", async () => {
    const ctx = makeTestContext();
    await add(ctx, [
      "source",
      "--title",
      "Old title",
      "--body",
      "old body",
      "--payload",
      '{"source_type":"youtube","author":"Karpathy","published_at":"2024-01-01"}',
      "--dedupe-key",
      KEY,
    ]);

    const second = await add(ctx, [
      "source",
      "--title",
      "New title",
      "--body",
      "new body",
      // author dropped: an upsert states the finished state, so an omitted
      // field is a removed field — not a merge patch
      "--payload",
      '{"source_type":"podcast","published_at":"2025-06-01"}',
      "--dedupe-key",
      KEY,
    ]);

    expect(second).toMatchObject({
      title: "New title",
      body_length: "new body".length,
      payload: { source_type: "podcast", published_at: "2025-06-01" },
      occurred_at: "2025-06-01", // the published_at mirror re-fires (defect 05)
    });
    expect(second.payload.author).toBeUndefined();

    const full = json(
      (await runCommand(["get", second.id, "--with-body"], ctx)).stdout
    );
    expect(full.body).toBe("new body");
    expect(full.dedupe_key).toBe(KEY);
  });

  it("tags are reconciled to the second add's set, not merged", async () => {
    const ctx = makeTestContext();
    await add(ctx, [
      "doc",
      "--title",
      "Runbook",
      "--payload",
      '{"doc_type":"runbook"}',
      "--tag",
      "topic/recall",
      "--tag",
      "topic/dropped",
      "--dedupe-key",
      "docs/runbook.md",
    ]);

    const second = await add(ctx, [
      "doc",
      "--title",
      "Runbook",
      "--payload",
      '{"doc_type":"runbook"}',
      "--tag",
      "topic/recall",
      "--tag",
      "topic/added",
      "--dedupe-key",
      "docs/runbook.md",
    ]);

    expect(second.tags.sort()).toEqual(["topic/added", "topic/recall"]);

    // and the dropped tag is gone from the store, not just the response
    const byDropped = json(
      (await runCommand(["query", "--tag", "topic/dropped"], ctx)).stdout
    );
    expect(byDropped).toEqual([]);
  });

  it("a changed body rebuilds the chunk layer; an identical body leaves it alone", async () => {
    const ctx = makeTestContext();
    const long = (word: string) => `${word} `.repeat(4000).trim();

    const first = await add(ctx, [
      "source",
      "--title",
      "Transcript",
      "--body",
      long("alpha"),
      "--payload",
      '{"source_type":"youtube"}',
      "--dedupe-key",
      KEY,
    ]);
    expect(first.chunks_created).toBeGreaterThan(1);

    const chunkIds = () => {
      const db = openDatabase(ctx.dbPath);
      const ids = db
        .all("SELECT id FROM nodes WHERE kind = 'chunk' ORDER BY id")
        .map((r) => r.id as string);
      db.close();
      return ids;
    };
    const before = chunkIds();

    // identical body: a re-sync of an unchanged corpus must not churn ids
    const same = await add(ctx, [
      "source",
      "--title",
      "Transcript",
      "--body",
      long("alpha"),
      "--payload",
      '{"source_type":"youtube"}',
      "--dedupe-key",
      KEY,
    ]);
    expect(same).toMatchObject({
      upserted: true,
      chunks_created: 0,
      chunks_removed: 0,
    });
    expect(chunkIds()).toEqual(before);

    // changed body: the old chunks go, or recall answers with text the
    // source no longer contains (report 03)
    const changed = await add(ctx, [
      "source",
      "--title",
      "Transcript",
      "--body",
      long("zebrafish"),
      "--payload",
      '{"source_type":"youtube"}',
      "--dedupe-key",
      KEY,
    ]);
    expect(changed.chunks_removed).toBe(before.length);
    expect(changed.chunks_created).toBeGreaterThan(1);
    expect(chunkIds()).not.toEqual(before);

    const stale = json((await runCommand(["query", "alpha"], ctx)).stdout);
    expect(stale).toEqual([]);
  });

  it("the same key under a different kind is a different node", async () => {
    const ctx = makeTestContext();
    const source = await add(ctx, [
      "source",
      "--title",
      "Talk",
      "--payload",
      '{"source_type":"youtube"}',
      "--dedupe-key",
      KEY,
    ]);
    const note = await add(ctx, [
      "note",
      "--title",
      "Notes on the talk",
      "--dedupe-key",
      KEY,
    ]);

    expect(note.id).not.toBe(source.id);
    expect(note.upserted).toBe(false);
    expect(nodeCount(ctx)).toBe(2);
  });

  it("add without --dedupe-key is unchanged, duplicates included", async () => {
    const ctx = makeTestContext();
    const first = await add(ctx, ["note", "--title", "Same title"]);
    const second = await add(ctx, ["note", "--title", "Same title"]);

    expect(second.id).not.toBe(first.id);
    expect(nodeCount(ctx)).toBe(2);
    // no upsert reporting leaks into the plain response
    expect(second).not.toHaveProperty("upserted");
    expect(second).not.toHaveProperty("chunks_removed");
    expect(second.dedupe_key).toBeNull();
  });

  it("a key held by a soft-deleted node refuses, naming the node to restore", async () => {
    const ctx = makeTestContext();
    const first = await add(ctx, [
      "note",
      "--title",
      "Deleted later",
      "--dedupe-key",
      "stable-slug",
    ]);
    await runCommand(["delete", first.id], ctx);

    const res = await runCommand(
      [
        "add",
        "note",
        "--title",
        "Deleted later",
        "--dedupe-key",
        "stable-slug",
      ],
      ctx
    );

    expect(res.exitCode).toBe(1);
    expect(res.stdout).toBe("");
    const err = json(res.stderr).error;
    expect(err.code).toBe("NOT_FOUND");
    expect(err.message).toContain(first.id);
    expect(err.message).toContain("restore");
    expect(nodeCount(ctx)).toBe(1); // nothing created behind the error

    // restoring makes the key usable again
    await runCommand(["restore", first.id], ctx);
    const after = await add(ctx, [
      "note",
      "--title",
      "Restored and re-synced",
      "--dedupe-key",
      "stable-slug",
    ]);
    expect(after).toMatchObject({ id: first.id, upserted: true });
    expect(nodeCount(ctx)).toBe(1);
  });

  it("links stay additive on upsert: a repeated --link is a no-op, not DUPLICATE_EDGE", async () => {
    const ctx = makeTestContext();
    const idea = await add(ctx, ["idea", "--title", "Anchor"]);
    const link = ["--link", `${idea.id}:part_of`];

    const first = await add(ctx, [
      "note",
      "--title",
      "Fragment",
      "--dedupe-key",
      "frag-1",
      ...link,
    ]);
    expect(first.links_created).toEqual([{ dst: idea.id, rel: "part_of" }]);

    const second = await add(ctx, [
      "note",
      "--title",
      "Fragment",
      "--dedupe-key",
      "frag-1",
      ...link,
    ]);
    expect(second.links_created).toEqual([]); // already there, nothing created

    // an edge another agent added is not the caller's to remove
    await runCommand(["link", second.id, idea.id, "references"], ctx);
    const third = await add(ctx, [
      "note",
      "--title",
      "Fragment",
      "--dedupe-key",
      "frag-1",
    ]);
    const edges = json(
      (await runCommand(["get", third.id, "--with-edges"], ctx)).stdout
    ).edges.out;
    expect(edges.map((e: { rel: string }) => e.rel).sort()).toEqual([
      "part_of",
      "references",
    ]);
  });

  it("re-running an identical bulk load leaves exactly N nodes", async () => {
    const ctx = makeTestContext();
    const load = async () => {
      for (const n of [1, 2, 3, 4, 5]) {
        await add(ctx, [
          "source",
          "--title",
          `Item ${n}`,
          "--body",
          `body of item ${n}`,
          "--payload",
          '{"source_type":"article"}',
          "--tag",
          "topic/corpus",
          "--dedupe-key",
          `corpus/item-${n}`,
        ]);
      }
    };

    await load();
    expect(nodeCount(ctx, "source")).toBe(5);
    await load();
    expect(nodeCount(ctx, "source")).toBe(5);
    expect(nodeCount(ctx)).toBe(5); // no stray chunks either

    const listed = json(
      (await runCommand(["query", "--tag", "topic/corpus"], ctx)).stdout
    );
    expect(listed).toHaveLength(5);
  });

  it("an empty --dedupe-key is INVALID_ARGS", async () => {
    const res = await runCommand(
      ["add", "note", "--title", "x", "--dedupe-key", ""],
      makeTestContext()
    );
    expect(res.exitCode).toBe(1);
    expect(json(res.stderr).error.code).toBe("INVALID_ARGS");
  });

  it("a failed upsert leaves the existing node untouched", async () => {
    const ctx = makeTestContext();
    const first = await add(ctx, [
      "source",
      "--title",
      "Good",
      "--body",
      "original body",
      "--payload",
      '{"source_type":"youtube"}',
      "--dedupe-key",
      KEY,
    ]);

    // a bad link aborts the whole add, upsert branch included (T5.6)
    const res = await runCommand(
      [
        "add",
        "source",
        "--title",
        "Replaced",
        "--body",
        "replacement body",
        "--payload",
        '{"source_type":"youtube"}',
        "--dedupe-key",
        KEY,
        "--link",
        "MISSING:part_of",
      ],
      ctx
    );
    expect(res.exitCode).toBe(1);
    expect(json(res.stderr).error.code).toBe("NOT_FOUND");

    const node = json(
      (await runCommand(["get", first.id, "--with-body"], ctx)).stdout
    );
    expect(node.title).toBe("Good");
    expect(node.body).toBe("original body");
  });
});
