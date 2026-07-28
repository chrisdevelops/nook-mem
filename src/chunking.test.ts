import { describe, expect, it } from "vitest";
import { runCommand } from "./run-command";
import { openDatabase } from "./sqlite";
import { makeTestContext } from "./testing";

const para = (n: number) =>
  `Paragraph ${n} of the episode covers a topic in some depth, wandering through examples and asides the way podcast conversations do.`;

// ~12k tokens (chars/4): ~370 paragraphs of ~130 chars
const LONG_BODY = Array.from({ length: 370 }, (_, i) => para(i + 1)).join(
  "\n\n"
);
const SHORT_BODY = Array.from({ length: 15 }, (_, i) => para(i + 1)).join(
  "\n\n"
);

/** A long body whose every paragraph names `subject`. */
const longBodyAbout = (subject: string) =>
  Array.from(
    { length: 370 },
    (_, i) =>
      `Paragraph ${i + 1} of the episode covers ${subject} in some depth, wandering through examples and asides the way conversations do.`
  ).join("\n\n");

async function addSource(
  ctx: ReturnType<typeof makeTestContext>,
  title: string,
  body: string
) {
  const res = await runCommand(
    [
      "add",
      "source",
      "--title",
      title,
      "--payload",
      '{"source_type":"article"}',
      "--body",
      body,
    ],
    ctx
  );
  if (res.exitCode !== 0) throw new Error(res.stderr);
  return JSON.parse(res.stdout) as { id: string; chunks_created: number };
}

/** (id, body) of every live chunk, in position order. */
function chunkRows(dbPath: string) {
  const db = openDatabase(dbPath);
  const rows = db.all(
    `SELECT id, title, body FROM nodes
     WHERE kind = 'chunk' AND deleted_at IS NULL
     ORDER BY json_extract(payload, '$.position')`
  );
  db.close();
  return rows as Array<{ id: string; title: string; body: string }>;
}

describe("Item 5 — source auto-chunking", () => {
  it("T5.9 long source auto-chunks", async () => {
    const ctx = makeTestContext({ stdin: LONG_BODY });
    const res = await runCommand(
      [
        "add",
        "source",
        "--title",
        "Pod ep 41",
        "--payload",
        '{"source_type":"podcast"}',
        "--body-stdin",
      ],
      ctx
    );

    expect(res.exitCode).toBe(0);
    const source = JSON.parse(res.stdout);
    expect(source.chunks_created).toBeGreaterThanOrEqual(3);
    expect(source.body_length).toBe(LONG_BODY.length); // source keeps full body

    const db = openDatabase(ctx.dbPath);
    const chunks = db.all(
      `SELECT n.id, n.title, n.body, n.payload FROM nodes n WHERE n.kind = 'chunk' ORDER BY json_extract(n.payload, '$.position')`
    );
    expect(chunks).toHaveLength(source.chunks_created);
    chunks.forEach((c, i) => {
      expect(JSON.parse(c.payload as string).position).toBe(i + 1);
      expect(c.title).toBe(`Pod ep 41 (${i + 1}/${chunks.length})`);
    });
    const edges = db.all(
      "SELECT src, rel, origin FROM edges WHERE dst = ?",
      source.id
    );
    db.close();
    expect(edges).toHaveLength(chunks.length);
    for (const e of edges) expect(e.rel).toBe("part_of");
  });

  it("T5.10 short source does not chunk", async () => {
    const ctx = makeTestContext({ stdin: SHORT_BODY });
    const res = await runCommand(
      [
        "add",
        "source",
        "--title",
        "Quick read",
        "--payload",
        '{"source_type":"article"}',
        "--body-stdin",
      ],
      ctx
    );

    const source = JSON.parse(res.stdout);
    expect(source.chunks_created).toBe(0);
    const db = openDatabase(ctx.dbPath);
    expect(
      db.get("SELECT COUNT(*) AS n FROM nodes WHERE kind = 'chunk'")?.n
    ).toBe(0);
    db.close();
  });

  it("a body with no sentence punctuation still chunks (defect 01)", async () => {
    const body = Array.from({ length: 30_000 }, (_, i) => `word${i}`).join(" ");
    const ctx = makeTestContext({ stdin: body });

    const res = await runCommand(
      [
        "add",
        "source",
        "--title",
        "Auto captions",
        "--payload",
        '{"source_type":"youtube"}',
        "--body-stdin",
      ],
      ctx
    );

    const source = JSON.parse(res.stdout);
    expect(source.chunks_created).toBeGreaterThan(1);
    for (const c of chunkRows(ctx.dbPath)) {
      expect(Math.ceil(c.body.length / 4)).toBeLessThanOrEqual(3000);
    }
  });

  it("update --body re-chunks; stale chunks leave recall (defect 03)", async () => {
    const ctx = makeTestContext();
    const source = await addSource(
      ctx,
      "Update Test",
      longBodyAbout("pelicans")
    );
    expect(source.chunks_created).toBeGreaterThan(1);
    const before = chunkRows(ctx.dbPath);

    const res = await runCommand(
      ["update", source.id, "--body", longBodyAbout("narwhals")],
      ctx
    );

    expect(res.exitCode).toBe(0);
    const updated = JSON.parse(res.stdout);
    expect(updated.chunks_removed).toBe(before.length);
    expect(updated.chunks_created).toBeGreaterThan(1);

    const after = chunkRows(ctx.dbPath);
    for (const c of after) expect(c.body).not.toContain("pelicans");
    expect(after.map((c) => c.body).join("\n\n")).toBe(
      longBodyAbout("narwhals")
    );

    // the replaced text is gone from recall; the new text is chunk-granular
    expect(
      JSON.parse((await runCommand(["query", "pelicans"], ctx)).stdout)
    ).toEqual([]);
    const fresh = JSON.parse(
      (await runCommand(["query", "narwhals"], ctx)).stdout
    );
    expect(fresh[0].kind).toBe("chunk");
  });

  it("update without --body leaves the chunk layer untouched (defect 03)", async () => {
    const ctx = makeTestContext();
    const source = await addSource(ctx, "Title Test", longBodyAbout("puffins"));
    const before = chunkRows(ctx.dbPath);

    const res = await runCommand(
      ["update", source.id, "--title", "Retitled"],
      ctx
    );

    expect(res.exitCode).toBe(0);
    expect(JSON.parse(res.stdout).chunks_created).toBeUndefined();
    expect(chunkRows(ctx.dbPath)).toEqual(before);
  });

  it("update --body with an identical body is a chunk no-op (defect 03)", async () => {
    const ctx = makeTestContext();
    const body = longBodyAbout("herons");
    const source = await addSource(ctx, "Same Body", body);
    const before = chunkRows(ctx.dbPath);

    const res = await runCommand(["update", source.id, "--body", body], ctx);

    expect(res.exitCode).toBe(0);
    expect(JSON.parse(res.stdout)).toMatchObject({
      chunks_created: 0,
      chunks_removed: 0,
    });
    expect(chunkRows(ctx.dbPath)).toEqual(before);
  });

  it("update long → short body drops the chunk layer entirely (defect 03)", async () => {
    const ctx = makeTestContext();
    const source = await addSource(ctx, "Shrinking", longBodyAbout("egrets"));
    const before = chunkRows(ctx.dbPath);
    expect(before.length).toBeGreaterThan(1);

    const res = await runCommand(
      ["update", source.id, "--body", SHORT_BODY],
      ctx
    );

    expect(JSON.parse(res.stdout)).toMatchObject({
      chunks_created: 0,
      chunks_removed: before.length,
    });
    expect(chunkRows(ctx.dbPath)).toEqual([]);
  });

  it("chunk dedup: query returns one best chunk per document, not the source", async () => {
    const ctx = makeTestContext({ stdin: LONG_BODY });
    const added = JSON.parse(
      (
        await runCommand(
          [
            "add",
            "source",
            "--title",
            "Pod ep 41",
            "--payload",
            '{"source_type":"podcast"}',
            "--body-stdin",
          ],
          ctx
        )
      ).stdout
    );
    expect(added.chunks_created).toBeGreaterThan(1);

    // "wandering" appears in every paragraph → source body AND every chunk match
    const hits = JSON.parse(
      (await runCommand(["query", "wandering"], ctx)).stdout
    ) as Array<{ id: string; kind: string }>;

    expect(hits).toHaveLength(1);
    expect(hits[0]!.kind).toBe("chunk");
    expect(hits[0]!.id).not.toBe(added.id);
  });
});
