import { describe, expect, it } from "vitest";
import { runCommand } from "./run-command";
import { makeTestContext } from "./testing";

describe("Item 13 — suggester (suggest / review / accept / reject)", () => {
  it("T13.3 shared-tag overlap proposes the pair and names the tag", async () => {
    const ctx = makeTestContext();
    const add = async (args: string[]) =>
      JSON.parse((await runCommand(["add", ...args], ctx)).stdout);
    const a = await add([
      "note",
      "--title",
      "Crow taxidermy sketches",
      "--tag",
      "story/crows",
    ]);
    const b = await add([
      "note",
      "--title",
      "Murder plot outline",
      "--tag",
      "story/crows",
    ]);
    const untagged = await add(["note", "--title", "Tax receipts"]);
    const gone = await add([
      "note",
      "--title",
      "Old crow notes",
      "--tag",
      "story/crows",
    ]);
    await runCommand(["delete", gone.id], ctx);

    await runCommand(["suggest"], ctx);
    const pending = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string; reason: string }>;
    const pairs = pending.map((s) => `${s.src}|${s.dst}`);

    expect(pairs).toContain(`${a.id}|${b.id}`); // canonical src < dst
    expect(
      pending.find((s) => s.src === a.id && s.dst === b.id)!.reason
    ).toContain("shared-tags:story/crows");
    // no tag overlap, no FTS overlap → not a candidate
    expect(pairs.filter((p) => p.includes(untagged.id))).toEqual([]);
    // soft-deleted nodes are not candidates
    expect(pairs.filter((p) => p.includes(gone.id))).toEqual([]);
  });

  it("T13.4 FTS similarity proposes overlapping titles; chunks stay out of it", async () => {
    const para = (n: number) =>
      `Paragraph ${n} of the recording meanders through fermentation talk at length, as these conversations tend to do.`;
    const ctx = makeTestContext({
      stdin: Array.from({ length: 370 }, (_, i) => para(i + 1)).join("\n\n"),
    });
    const add = async (args: string[]) =>
      JSON.parse((await runCommand(["add", ...args], ctx)).stdout);
    const a = await add(["note", "--title", "Sourdough starter hydration log"]);
    const b = await add(["note", "--title", "Sourdough hydration experiments"]);
    const unrelated = await add(["note", "--title", "Bike maintenance"]);
    const source = await add([
      "source",
      "--title",
      "Fermentation pod ep 12",
      "--payload",
      '{"source_type":"podcast"}',
      "--body-stdin",
    ]);
    expect(source.chunks_created).toBeGreaterThan(1);

    await runCommand(["suggest"], ctx);
    const pending = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string; reason: string }>;
    const pairs = pending.map((s) => `${s.src}|${s.dst}`);

    expect(pairs).toContain(`${a.id}|${b.id}`);
    expect(pending.find((s) => s.src === a.id && s.dst === b.id)!.reason).toBe(
      "fts-similarity"
    );
    // one shared common word is not similarity
    expect(pairs.filter((p) => p.includes(unrelated.id))).toEqual([]);
    // near-identical chunk-sibling titles are mechanical, not similarity
    const chunkIds = new Set(
      pending
        .flatMap((s) => [s.src, s.dst])
        .filter((id) => id !== a.id && id !== b.id && id !== unrelated.id)
    );
    expect([...chunkIds].filter((id) => id !== source.id)).toEqual([]);
  });

  it("T13.5 pairs already connected by any edge are not proposed", async () => {
    const ctx = makeTestContext();
    const add = async (args: string[]) =>
      JSON.parse((await runCommand(["add", ...args], ctx)).stdout);
    const a = await add([
      "note",
      "--title",
      "Greenhouse irrigation",
      "--tag",
      "garden/plans",
    ]);
    const b = await add([
      "note",
      "--title",
      "Raised bed layout",
      "--tag",
      "garden/plans",
      "--link",
      `${a.id}:relates_to`,
    ]);

    const res = JSON.parse((await runCommand(["suggest"], ctx)).stdout);
    expect(res.created).toBe(0);
    const pending = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string }>;
    expect(pending.filter((s) => s.src === a.id || s.dst === b.id)).toEqual([]);
  });

  it("T13.6 accept creates the suggested edge and flips the row — reversed args included", async () => {
    const ctx = makeTestContext();
    const add = async (args: string[]) =>
      JSON.parse((await runCommand(["add", ...args], ctx)).stdout);
    // one shared-tag pair (a added first → a.id < b.id, the canonical order)
    const a = await add([
      "note",
      "--title",
      "Irrigation schedule",
      "--tag",
      "garden/plans",
    ]);
    const b = await add([
      "note",
      "--title",
      "Raised bed rotation",
      "--tag",
      "garden/plans",
    ]);
    const loner = await add(["note", "--title", "Unrelated jotting"]);

    await runCommand(["suggest"], ctx);
    const before = JSON.parse(
      (await runCommand(["stats"], ctx)).stdout
    ).suggestions_pending;
    expect(before).toBeGreaterThanOrEqual(1);

    // accept with the arguments reversed; canonical row is (a, b)
    const res = await runCommand(["suggest", "accept", b.id, a.id], ctx);
    expect(res.exitCode).toBe(0);
    const accepted = JSON.parse(res.stdout);
    expect(accepted.status).toBe("accepted");
    expect(accepted.edge).toEqual({
      src: a.id,
      dst: b.id,
      rel: "relates_to",
      weight: 1.0,
      origin: "suggested",
    });

    // row flipped: out of review, out of the stats backlog
    const pending = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string }>;
    expect(
      pending.find((s) => s.src === a.id && s.dst === b.id)
    ).toBeUndefined();
    const after = JSON.parse(
      (await runCommand(["stats"], ctx)).stdout
    ).suggestions_pending;
    expect(after).toBe(before - 1);

    // the edge is real and re-running suggest does not re-propose the pair
    const edges = JSON.parse(
      (await runCommand(["get", a.id, "--with-edges"], ctx)).stdout
    ).edges;
    expect(edges.out).toContainEqual(
      expect.objectContaining({
        dst: b.id,
        rel: "relates_to",
        origin: "suggested",
      })
    );
    await runCommand(["suggest"], ctx);
    const again = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string }>;
    expect(again.find((s) => s.src === a.id && s.dst === b.id)).toBeUndefined();

    // unknown pair → NOT_FOUND
    const missing = await runCommand(
      ["suggest", "accept", a.id, loner.id],
      ctx
    );
    expect(missing.exitCode).toBe(1);
    expect(JSON.parse(missing.stderr).error.code).toBe("NOT_FOUND");
  });

  it("T13.8 accept when the edge already exists keeps the existing origin", async () => {
    const ctx = makeTestContext();
    const add = async (args: string[]) =>
      JSON.parse((await runCommand(["add", ...args], ctx)).stdout);
    const a = await add([
      "note",
      "--title",
      "Irrigation schedule",
      "--tag",
      "garden/plans",
    ]);
    const b = await add([
      "note",
      "--title",
      "Raised bed rotation",
      "--tag",
      "garden/plans",
    ]);

    await runCommand(["suggest"], ctx);
    // the pair gets linked manually after the suggestion was computed
    await runCommand(["link", a.id, b.id, "relates_to"], ctx);

    const res = await runCommand(["suggest", "accept", a.id, b.id], ctx);

    expect(res.exitCode).toBe(0);
    const accepted = JSON.parse(res.stdout);
    expect(accepted.status).toBe("accepted");
    expect(accepted.edge.origin).toBe("direct"); // silent no-op, origin kept

    const pending = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string }>;
    expect(
      pending.find((s) => s.src === a.id && s.dst === b.id)
    ).toBeUndefined();
  });

  it("T13.7 rejected pairs never reappear, in either direction", async () => {
    const ctx = makeTestContext();
    const add = async (args: string[]) =>
      JSON.parse((await runCommand(["add", ...args], ctx)).stdout);
    const a = await add([
      "note",
      "--title",
      "Irrigation schedule",
      "--tag",
      "garden/plans",
    ]);
    const b = await add([
      "note",
      "--title",
      "Raised bed rotation",
      "--tag",
      "garden/plans",
    ]);

    await runCommand(["suggest"], ctx);

    // reject with reversed arguments; canonical row is (a, b)
    const res = await runCommand(["suggest", "reject", b.id, a.id], ctx);
    expect(res.exitCode).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({
      src: a.id,
      dst: b.id,
      status: "rejected",
    });

    // recompute twice: the pair stays gone and no edge ever appears
    await runCommand(["suggest"], ctx);
    await runCommand(["suggest"], ctx);
    const pending = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string }>;
    expect(
      pending.find((s) => s.src === a.id && s.dst === b.id)
    ).toBeUndefined();
    const edges = JSON.parse(
      (await runCommand(["get", a.id, "--with-edges"], ctx)).stdout
    ).edges;
    expect(edges.out).toEqual([]);
    expect(edges.in).toEqual([]);
  });

  it("T13.8 corpus-saturated title terms carry no similarity signal (#19)", async () => {
    const ctx = makeTestContext();
    // 25 notes whose only shared words blanket the whole corpus: a term in
    // (almost) every title is a stopword for similarity, not a connection
    for (let i = 0; i < 25; i++) {
      const res = await runCommand(
        ["add", "note", "--title", `standup minutes item${i}`],
        ctx
      );
      expect(res.exitCode).toBe(0);
    }

    const created = JSON.parse(
      (await runCommand(["suggest"], ctx)).stdout
    ).created;
    expect(created).toBe(0);
  });

  it("T13.9 a tag over the document-frequency ceiling is corpus structure, not similarity (defect 06)", async () => {
    const ctx = makeTestContext();
    const add = async (args: string[]) =>
      JSON.parse((await runCommand(["add", ...args], ctx)).stdout);
    // 22 items under one structural tag: pairwise that is 231 candidates, and
    // every one of them already reaches the other through the shared tag
    for (let i = 0; i < 22; i++) {
      await add(["note", "--title", `Bulk item${i}`, "--tag", "author/x"]);
    }
    // two of them also share a genuinely rare topic — the signal `suggest` exists for
    const a = await add([
      "note",
      "--title",
      "Kordent mesh rollout",
      "--tag",
      "author/x",
      "--tag",
      "topic/k0rdent",
    ]);
    const b = await add([
      "note",
      "--title",
      "Sourdough hydration",
      "--tag",
      "author/x",
      "--tag",
      "topic/k0rdent",
    ]);

    const created = JSON.parse(
      (await runCommand(["suggest"], ctx)).stdout
    ).created;
    const pending = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string; reason: string }>;

    // 24 live nodes → ceiling 20; author/x sits on all 24 and proposes nothing
    expect(created).toBe(1);
    expect(pending).toHaveLength(1);
    expect(pending[0]!.src).toBe(a.id);
    expect(pending[0]!.dst).toBe(b.id);
    expect(pending[0]!.reason).toBe("shared-tags:topic/k0rdent");
  });

  it("T13.10 a rarer shared tag outranks a common one (defect 06)", async () => {
    const ctx = makeTestContext();
    const add = async (args: string[]) =>
      JSON.parse((await runCommand(["add", ...args], ctx)).stdout);
    // under the ceiling, so still candidates — but a tag on 12 nodes is
    // weaker evidence than one on 2
    for (let i = 0; i < 12; i++) {
      await add(["note", "--title", `Bulk item${i}`, "--tag", "format/talk"]);
    }
    // these two share both tags; the rare one is what makes them a pair
    const a = await add([
      "note",
      "--title",
      "Kordent mesh rollout",
      "--tag",
      "format/talk",
      "--tag",
      "topic/k0rdent",
    ]);
    const b = await add([
      "note",
      "--title",
      "Sourdough hydration",
      "--tag",
      "format/talk",
      "--tag",
      "topic/k0rdent",
    ]);

    await runCommand(["suggest"], ctx);
    const pending = JSON.parse(
      (await runCommand(["suggest", "review"], ctx)).stdout
    ) as Array<{ src: string; dst: string; score: number; reason: string }>;

    // review orders by score, so the rare pair is what a human sees first,
    // named for the tag that earned it the place
    expect(pending[0]!.src).toBe(a.id);
    expect(pending[0]!.dst).toBe(b.id);
    expect(pending[0]!.reason).toBe("shared-tags:topic/k0rdent");
    const rare = pending[0]!.score;
    const common = pending.filter((s) =>
      s.reason.startsWith("shared-tags:format/talk")
    );
    expect(common).not.toHaveLength(0);
    for (const c of common) expect(c.score).toBeLessThan(rare);
  });
});
