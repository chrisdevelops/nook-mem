import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Context } from "./context";
import { openStore } from "./store";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");

function bareContext(overrides: Partial<Context>): Context {
  const dir = mkdtempSync(join(tmpdir(), "mem-test-"));
  let tick = 0;
  let idCounter = 0;
  return {
    dbPath: join(dir, "memory.db"),
    clock: () => new Date(T0 + tick++ * 1000),
    generateId: () => `TESTID${String(++idCounter).padStart(20, "0")}`,
    ...overrides,
  };
}

/**
 * Deterministic Context per TDD §1: temp dbPath, clock starting
 * 2026-01-01T00:00:00.000Z advancing +1s per call, sequential TESTID ulids.
 * The database is pre-migrated as fixture setup (with a constant setup
 * clock) so the first write in a test lands at T+0.
 */
export function makeTestContext(overrides: Partial<Context> = {}): Context {
  const ctx = bareContext(overrides);
  openStore(ctx.dbPath, () => new Date(T0)).close();
  return ctx;
}

/** No pre-migration: for tests exercising first-run behavior (T2.x). */
export function makeUnmigratedContext(
  overrides: Partial<Context> = {}
): Context {
  return bareContext(overrides);
}

/** `mem add` through the real CLI; throws on a non-zero exit. */
export async function addNode(
  ctx: Context,
  args: string[]
): Promise<{ id: string }> {
  const { runCommand } = await import("./run-command");
  const res = await runCommand(["add", ...args], ctx);
  if (res.exitCode !== 0) throw new Error(`add failed: ${res.stderr}`);
  return JSON.parse(res.stdout);
}

/**
 * Standard graph fixture: 8 nodes, 3 edges, 3 tags — everything through the
 * real add command, edges via --link. Mapped onto the 6-kind agent-memory
 * vocabulary (note/idea/insight/source/doc/chunk):
 *
 *   <id:1> idea  "Second brain memory layer"   exploring   tag topic/recall   anchor
 *   <id:2> idea  "Recall ranking weights"      committed   {category}   part_of <id:1>
 *   <id:3> idea  "Recall dedup strategy"        shelved (terminal)        part_of <id:1>
 *   <id:4> doc   "Anthropic context engineering"
 *   <id:5> note  "Prompt caching gotchas"       distinctive body          about   <id:4>
 *   <id:6> source "Karpathy agentic systems talk"  published 08:00  tag topic/agents
 *   <id:7> insight "Guardrails beat instructions"  occurred 14:00  tag topic/sqlite
 *   <id:8> chunk "Transcript segment one"        position 0
 */
export async function seedStandardGraph(ctx: Context): Promise<void> {
  const add = (args: string[]) => addNode(ctx, args);

  await add([
    "idea",
    "--title",
    "Second brain memory layer",
    "--status",
    "exploring",
    "--tag",
    "topic/recall",
  ]); // <id:1>
  await add([
    "idea",
    "--title",
    "Recall ranking weights",
    "--status",
    "committed",
    "--payload",
    '{"category":"product"}',
    "--link",
    `${testId(1)}:part_of`,
  ]); // <id:2>
  await add([
    "idea",
    "--title",
    "Recall dedup strategy",
    "--status",
    "shelved",
    "--link",
    `${testId(1)}:part_of`,
  ]); // <id:3>
  await add(["doc", "--title", "Anthropic context engineering"]); // <id:4>
  await add([
    "note",
    "--title",
    "Prompt caching gotchas",
    "--body",
    "the cache write window closes after five minutes",
    "--link",
    `${testId(4)}:about`,
  ]); // <id:5>
  await add([
    "source",
    "--title",
    "Karpathy agentic systems talk",
    // sources derive occurred_at from published_at (SPEC §3.1 mirror)
    "--payload",
    '{"source_type":"youtube","published_at":"2026-01-01T08:00:00.000Z"}',
    "--tag",
    "topic/agents",
  ]); // <id:6>
  await add([
    "insight",
    "--title",
    "Guardrails beat instructions",
    "--payload",
    '{"confidence":0.8}',
    "--occurred-at",
    "2026-01-01T14:00:00.000Z",
    "--tag",
    "topic/sqlite",
  ]); // <id:7>
  await add([
    "chunk",
    "--title",
    "Transcript segment one",
    "--payload",
    '{"position":0}',
  ]); // <id:8>
}

/** `<id:n>` as written in TDD §1. */
export function testId(n: number): string {
  return `TESTID${String(n).padStart(20, "0")}`;
}
