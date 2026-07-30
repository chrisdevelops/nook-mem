import { describe, expect, it } from "vitest";
import { runCommand } from "./run-command";
import { openDatabase } from "./sqlite";
import { makeTestContext } from "./testing";

describe("Item 5 — add (capture & find slice)", () => {
  it("T5.1 minimal add", async () => {
    const ctx = makeTestContext();
    const res = await runCommand(
      ["add", "note", "--title", "Bun macros are compile-time"],
      ctx
    );

    expect(res.exitCode).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({
      id: "TESTID00000000000000000001",
      kind: "note",
      title: "Bun macros are compile-time",
      body_length: 0,
      payload: {},
      status: null,
      tags: [],
      dedupe_key: null,
      occurred_at: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      deleted_at: null,
      links_created: [],
      unresolved_links: [],
      chunks_created: 0,
    });
  });

  it("T5.2 full add", async () => {
    const ctx = makeTestContext();
    const res = await runCommand(
      [
        "add",
        "idea",
        "--title",
        "Federated recall routing",
        "--payload",
        '{"category":"product"}',
        "--tag",
        "admin",
        "--tag",
        "personal",
        "--status",
        "committed",
        "--occurred-at",
        "2026-01-01T09:00:00.000Z",
      ],
      ctx
    );

    expect(res.exitCode).toBe(0);
    const node = JSON.parse(res.stdout);
    expect(node).toMatchObject({
      kind: "idea",
      title: "Federated recall routing",
      payload: { category: "product" },
      status: "committed",
      tags: ["admin", "personal"],
      occurred_at: "2026-01-01T09:00:00.000Z",
    });
  });

  it("T5.3 payload validation failure writes nothing", async () => {
    const ctx = makeTestContext();
    const res = await runCommand(
      [
        "add",
        "insight",
        "--title",
        "Caching wins",
        "--payload",
        '{"confidence":"high"}',
      ],
      ctx
    );

    expect(res.exitCode).toBe(1);
    expect(res.stdout).toBe("");
    const err = JSON.parse(res.stderr).error;
    expect(err.code).toBe("VALIDATION_FAILED");
    expect(err.message).toContain("confidence");

    const db = openDatabase(ctx.dbPath);
    expect(db.get("SELECT COUNT(*) AS n FROM nodes")?.n).toBe(0);
    db.close();
  });

  it("T5.4 invalid status for kind", async () => {
    const bad = await runCommand(
      ["add", "idea", "--title", "x", "--status", "someday"],
      makeTestContext()
    );
    expect(bad.exitCode).toBe(1);
    expect(JSON.parse(bad.stderr).error.code).toBe("INVALID_STATUS");

    const statusless = await runCommand(
      ["add", "note", "--title", "x", "--status", "open"],
      makeTestContext()
    );
    expect(statusless.exitCode).toBe(1);
    expect(JSON.parse(statusless.stderr).error.code).toBe("INVALID_STATUS");
  });

  it("T5.4b default status applied per kind", async () => {
    const ctx = makeTestContext();
    const idea = JSON.parse(
      (await runCommand(["add", "idea", "--title", "Loose thought"], ctx))
        .stdout
    );
    expect(idea.status).toBe("raw");

    // statusless kinds carry no status
    const note = JSON.parse(
      (await runCommand(["add", "note", "--title", "Jotting"], ctx)).stdout
    );
    expect(note.status).toBeNull();
  });
});
