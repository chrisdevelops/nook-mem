import { describe, expect, it } from "vitest";
import { runCommand } from "./run-command";
import { makeTestContext, seedStandardGraph, testId } from "./testing";

describe("Item 4/8 — FTS sync + query (capture & find slice)", () => {
  it("T4.1 added node is findable", async () => {
    const ctx = makeTestContext();
    const added = JSON.parse(
      (
        await runCommand(
          ["add", "note", "--title", "Tailscale subnet routing"],
          ctx
        )
      ).stdout
    );

    const res = await runCommand(["query", "tailscale"], ctx);

    expect(res.exitCode).toBe(0);
    const hits = JSON.parse(res.stdout) as Array<Record<string, unknown>>;
    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe(added.id);
  });

  it("T4.4 tags are searchable", async () => {
    const ctx = makeTestContext();
    const added = JSON.parse(
      (
        await runCommand(
          ["add", "note", "--title", "restless night", "--tag", "health/sleep"],
          ctx
        )
      ).stdout
    );

    const hits = JSON.parse((await runCommand(["query", "sleep"], ctx)).stdout);
    expect(hits.map((h: { id: string }) => h.id)).toEqual([added.id]);
  });

  it("T8.1 result carries the seven contract keys with a highlighted snippet", async () => {
    const ctx = makeTestContext();
    await runCommand(
      [
        "add",
        "note",
        "--title",
        "Square gotchas",
        "--body",
        "the payment capture window closes after seven days",
      ],
      ctx
    );

    const hits = JSON.parse(
      (await runCommand(["query", "payment capture"], ctx)).stdout
    );
    expect(hits).toHaveLength(1);
    expect(Object.keys(hits[0]).sort()).toEqual(
      ["hops", "id", "kind", "score", "snippet", "title", "via"].sort()
    );
    expect(hits[0].hops).toBe(0);
    expect(hits[0].via).toBeNull();
    expect(hits[0].score).toBeGreaterThan(0);
    expect(hits[0].snippet).toContain("<b>");
  });

  it("T8.8 no results is success", async () => {
    const res = await runCommand(["query", "zxqv"], makeTestContext());
    expect(res.exitCode).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual([]);
  });

  it("T8.2 kind filter", async () => {
    const ctx = makeTestContext();
    await seedStandardGraph(ctx);

    // <id:5> (note) matches and expands to <id:4> (doc) via `about`; the kind
    // filter drops that cross-kind neighbor from the results
    const hits = JSON.parse(
      (await runCommand(["query", "caching", "--kind", "note"], ctx)).stdout
    ) as Array<{ id: string; kind: string }>;

    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.kind).toBe("note");
    expect(hits.map((h) => h.id)).not.toContain(testId(4)); // doc neighbor filtered
  });

  it("T8.3 tag + time filters apply to occurred_at", async () => {
    const ctx = makeTestContext();
    await seedStandardGraph(ctx);

    // title/tags are FTS-indexed, payloads are not (SPEC §3.1); the source's
    // occurred_at (08:00) sits inside the window, the tag isolates it from the
    // chunk that also matches "karpathy"
    const inWindow = JSON.parse(
      (
        await runCommand(
          [
            "query",
            "karpathy",
            "--tag",
            "topic/agents",
            "--since",
            "2026-01-01",
            "--until",
            "2026-01-02",
          ],
          ctx
        )
      ).stdout
    );
    expect(inWindow.map((h: { id: string }) => h.id)).toEqual([testId(6)]);

    const outOfWindow = JSON.parse(
      (await runCommand(["query", "karpathy", "--since", "2026-01-02"], ctx))
        .stdout
    );
    expect(outOfWindow).toEqual([]);
  });

  it("T8.4 terminal-state exclusion and --include-closed", async () => {
    const ctx = makeTestContext();
    await seedStandardGraph(ctx);

    const byDefault = JSON.parse(
      (await runCommand(["query", "recall"], ctx)).stdout
    ).map((h: { id: string }) => h.id);
    expect(byDefault).not.toContain(testId(3)); // shelved idea hidden

    const withClosed = JSON.parse(
      (await runCommand(["query", "recall", "--include-closed"], ctx)).stdout
    ).map((h: { id: string }) => h.id);
    expect(withClosed).toContain(testId(3));

    // shelving a live match removes it from default results
    await runCommand(["update", testId(2), "--status", "shelved"], ctx);
    const afterShelve = JSON.parse(
      (await runCommand(["query", "recall"], ctx)).stdout
    ).map((h: { id: string }) => h.id);
    expect(afterShelve).not.toContain(testId(2));
  });

  it("T8.5 soft-deleted excluded even with --include-closed", async () => {
    const ctx = makeTestContext();
    await seedStandardGraph(ctx);
    await runCommand(["delete", testId(5)], ctx);

    for (const argv of [
      ["query", "cache write"],
      ["query", "cache write", "--include-closed"],
    ]) {
      const hits = JSON.parse((await runCommand(argv, ctx)).stdout);
      expect(hits.map((h: { id: string }) => h.id)).not.toContain(testId(5));
    }
  });

  it("T8.6 ordering property: title match outranks body-only match", async () => {
    const ctx = makeTestContext();
    await runCommand(
      ["add", "note", "--title", "misc", "--body", "kubernetes mentioned once"],
      ctx
    );
    await runCommand(["add", "note", "--title", "kubernetes ingress"], ctx);

    const hits = JSON.parse(
      (await runCommand(["query", "kubernetes"], ctx)).stdout
    );
    expect(hits.map((h: { title: string }) => h.title)).toEqual([
      "kubernetes ingress",
      "misc",
    ]);
  });

  it("T8.7 limit", async () => {
    const ctx = makeTestContext();
    for (let i = 1; i <= 5; i++) {
      await runCommand(["add", "note", "--title", `gardening tip ${i}`], ctx);
    }

    const hits = JSON.parse(
      (await runCommand(["query", "gardening", "--limit", "2"], ctx)).stdout
    );
    expect(hits).toHaveLength(2);
  });

  it("T8.10 no-text listing mode", async () => {
    const ctx = makeTestContext();
    await seedStandardGraph(ctx);

    const committed = JSON.parse(
      (
        await runCommand(
          ["query", "--kind", "idea", "--status", "committed"],
          ctx
        )
      ).stdout
    );
    expect(committed.map((h: { id: string }) => h.id)).toEqual([testId(2)]);
    expect(committed[0].score).toBeNull();
    expect(committed[0].snippet).toBeNull();

    const sources = JSON.parse(
      (
        await runCommand(
          ["query", "--kind", "source", "--since", "2026-01-01"],
          ctx
        )
      ).stdout
    );
    expect(sources.map((h: { id: string }) => h.id)).toEqual([testId(6)]);

    // recency order: listing is occurred_at→created_at descending
    const all = JSON.parse((await runCommand(["query"], ctx)).stdout);
    const keys = all.map((h: { id: string }) => h.id);
    expect(keys.indexOf(testId(7))).toBeLessThan(keys.indexOf(testId(6))); // 14:00 before 08:00
  });
});

describe("issue #3 — query text is literal by default, operators behind --raw", () => {
  /** `mem query …` — the full result, so exit code and stderr stay assertable. */
  async function findIds(
    ctx: ReturnType<typeof makeTestContext>,
    args: string[]
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return runCommand(["query", ...args], ctx);
  }

  it("T3.1 a hyphenated term is a literal phrase, not a NOT operator", async () => {
    const ctx = makeTestContext();
    const added = JSON.parse(
      (
        await runCommand(
          [
            "add",
            "note",
            "--title",
            "e2e-test2 harness",
            "--tag",
            "claude-code",
          ],
          ctx
        )
      ).stdout
    );

    for (const text of ["e2e-test2", "claude-code", "a-b-c"]) {
      const res = await findIds(ctx, [text]);
      expect(res.exitCode, `${text} exit`).toBe(0);
      expect(res.stderr, `${text} stderr`).toBe("");
    }
    const hits = JSON.parse((await findIds(ctx, ["claude-code"])).stdout);
    expect(hits.map((h: { id: string }) => h.id)).toEqual([added.id]);
  });

  it("T3.2 apostrophes, decimals, question marks and colons never reach FTS5 as syntax", async () => {
    const ctx = makeTestContext();
    await runCommand(
      [
        "add",
        "note",
        "--title",
        "software 3.0",
        "--body",
        "what does the agent's RAG: pipeline do",
      ],
      ctx
    );

    // implicit AND is unchanged; only the punctuation handling is under test,
    // so the question differs from the body by its trailing "?" alone
    const cases = [
      "agent's",
      "software 3.0",
      "what does the agent's RAG: pipeline do?",
      "RAG:",
    ];
    for (const text of cases) {
      const res = await findIds(ctx, [text]);
      expect(res.exitCode, `${text} exit`).toBe(0);
      expect(res.stderr, `${text} stderr`).toBe("");
      expect(JSON.parse(res.stdout).length, `${text} hits`).toBeGreaterThan(0);
    }
  });

  it("T3.3 a bare OR is a literal term by default and an operator under --raw", async () => {
    const ctx = makeTestContext();
    const vibe = JSON.parse(
      (await runCommand(["add", "note", "--title", "vibe coding"], ctx)).stdout
    );
    const agents = JSON.parse(
      (await runCommand(["add", "note", "--title", "agents at work"], ctx))
        .stdout
    );

    // literal: every token must match, including the token "OR" — nothing has it
    const literal = JSON.parse(
      (await findIds(ctx, ["vibe coding OR agents"])).stdout
    );
    expect(literal).toEqual([]);

    // raw: FTS5 disjunction, both notes match
    const raw = JSON.parse(
      (await findIds(ctx, ["vibe coding OR agents", "--raw"])).stdout
    );
    expect(raw.map((h: { id: string }) => h.id).sort()).toEqual(
      [vibe.id, agents.id].sort()
    );
  });

  it("T3.4 --raw with unparseable syntax is INVALID_ARGS, never SYSTEM", async () => {
    const ctx = makeTestContext();
    const res = await findIds(ctx, ["foo-bar", "--raw"]);

    expect(res.exitCode).toBe(1);
    expect(res.stdout).toBe("");
    expect(JSON.parse(res.stderr).error.code).toBe("INVALID_ARGS");
  });

  it("T3.5 text with no searchable token is an empty result, not an error", async () => {
    const ctx = makeTestContext();
    await seedStandardGraph(ctx);

    const res = await findIds(ctx, ["???"]);
    expect(res.exitCode).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual([]);
  });
});
