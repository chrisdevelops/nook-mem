import { describe, expect, it } from "vitest";
import { runCommand } from "./run-command";
import { makeTestContext } from "./testing";

/** Every field report 04 adds, on one source. */
const FULL_PAYLOAD = {
  source_type: "youtube",
  url: "https://www.youtube.com/watch?v=7xTGNNLPyMI",
  local_path: "data/karpathy/youtube/deep-dive-llms/transcript.txt",
  duration_seconds: 12683,
  has_transcript: true,
};

async function addSource(
  ctx: ReturnType<typeof makeTestContext>,
  payload: Record<string, unknown>
) {
  return runCommand(
    [
      "add",
      "source",
      "--title",
      "Deep Dive into LLMs",
      "--payload",
      JSON.stringify(payload),
    ],
    ctx
  );
}

describe("defect 04 — source payload records where the material lives locally", () => {
  it("T4a.1 local_path / duration_seconds / has_transcript round-trip through get", async () => {
    const ctx = makeTestContext();
    const res = await addSource(ctx, FULL_PAYLOAD);
    expect(res.exitCode).toBe(0);
    const { id } = JSON.parse(res.stdout);

    const got = JSON.parse((await runCommand(["get", id], ctx)).stdout);
    expect(got.payload).toEqual(FULL_PAYLOAD);
  });

  it("T4a.2 a relative path is stored opaquely — never resolved or checked", async () => {
    const ctx = makeTestContext();
    // a path that does not exist, with traversal and spaces: mem must not
    // care. Resolution is the caller's, against a root mem does not know.
    const local_path = "../not real/./a b/transcript.txt";
    const { id } = JSON.parse(
      (await addSource(ctx, { source_type: "article", local_path })).stdout
    );

    const got = JSON.parse((await runCommand(["get", id], ctx)).stdout);
    expect(got.payload.local_path).toBe(local_path);
  });

  it("T4a.3 wrong types are rejected", async () => {
    const ctx = makeTestContext();
    const cases = [
      { source_type: "article", local_path: 12 },
      { source_type: "article", duration_seconds: "abc" },
      { source_type: "article", has_transcript: "yes" },
    ];

    for (const payload of cases) {
      const res = await addSource(ctx, payload);
      expect(res.exitCode, JSON.stringify(payload)).toBe(1);
      expect(JSON.parse(res.stderr).error.code).toBe("VALIDATION_FAILED");
    }
  });

  it("T4a.4 the schema stays closed — an unknown key is still rejected", async () => {
    const ctx = makeTestContext();
    const res = await addSource(ctx, {
      source_type: "article",
      transcript_path: "a/b.txt", // near-miss of the real field name
    });

    expect(res.exitCode).toBe(1);
    expect(JSON.parse(res.stderr).error.code).toBe("VALIDATION_FAILED");
  });

  it("T4a.5 all three stay optional — existing sources are unaffected", async () => {
    const ctx = makeTestContext();
    const res = await addSource(ctx, { source_type: "podcast" });

    expect(res.exitCode).toBe(0);
    const { id } = JSON.parse(res.stdout);
    const got = JSON.parse((await runCommand(["get", id], ctx)).stdout);
    expect(got.payload).toEqual({ source_type: "podcast" });
  });

  it("T4a.6 mem kinds source lists the new properties", async () => {
    const ctx = makeTestContext();
    const source = JSON.parse(
      (await runCommand(["kinds", "source"], ctx)).stdout
    );

    expect(Object.keys(source.payload_schema.properties)).toEqual(
      expect.arrayContaining([
        "local_path",
        "duration_seconds",
        "has_transcript",
      ])
    );
  });

  it("T4a.7 export/import round-trips a source carrying all three", async () => {
    const ctx = makeTestContext();
    const { id } = JSON.parse((await addSource(ctx, FULL_PAYLOAD)).stdout);

    const exported = await runCommand(["export"], ctx);
    const ctx2 = makeTestContext();
    const file = `${ctx2.dbPath}.export.jsonl`;
    const { writeFileSync } = await import("node:fs");
    writeFileSync(file, exported.stdout);
    await runCommand(["import", file], ctx2);

    const copy = JSON.parse((await runCommand(["get", id], ctx2)).stdout);
    expect(copy.payload).toEqual(FULL_PAYLOAD);
  });
});
