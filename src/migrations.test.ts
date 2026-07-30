import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { runCommand } from "./run-command";
import { makeUnmigratedContext } from "./testing";
import { openDatabase } from "./sqlite";
import { openStore } from "./store";

describe("Item 2 — migrations", () => {
  it("T2.1 fresh database applies all migrations", async () => {
    const ctx = makeUnmigratedContext();
    expect(existsSync(ctx.dbPath)).toBe(false);

    const res = await runCommand(["stats"], ctx);

    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe("");
    expect(JSON.parse(res.stdout)).toEqual({
      nodes: {},
      edges: 0,
      tags: 0,
      suggestions_pending: 0,
      deleted: 0,
    });
    expect(existsSync(ctx.dbPath)).toBe(true);

    const db = openDatabase(ctx.dbPath);
    const versions = db
      .all("SELECT version FROM schema_migrations ORDER BY version")
      .map((r) => r.version);
    db.close();
    expect(versions).toEqual([1, 2, 3]);
  });

  it("T2.2 idempotent — second run performs no migration writes", async () => {
    const ctx = makeUnmigratedContext();
    await runCommand(["stats"], ctx);

    const read = () => {
      const db = openDatabase(ctx.dbPath);
      const rows = db.all("SELECT version, applied_at FROM schema_migrations");
      db.close();
      return rows;
    };
    const first = read();

    const res = await runCommand(["stats"], ctx);
    expect(res.exitCode).toBe(0);
    // same rows, same applied_at: nothing re-applied (clock advances per
    // call, so a rewrite would change the timestamp)
    expect(read()).toEqual(first);
  });

  it("T2.4 002 repairs orphan chunks left by the pre-cascade delete (defect 02)", async () => {
    const ctx = makeUnmigratedContext();
    await runCommand(["stats"], ctx);

    const db = openDatabase(ctx.dbPath);
    const node = (id: string, kind: string, deletedAt: string | null) =>
      db.run(
        `INSERT INTO nodes (id, kind, title, body, payload, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, 'zebrafish telemetry', '{}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`,
        id,
        kind,
        id,
        deletedAt
      );
    const index = (id: string) =>
      db.run(
        "INSERT INTO nodes_fts (node_id, title, body, tags) VALUES (?, ?, 'zebrafish telemetry', '')",
        id,
        id
      );

    // (a) purged parent: the edge is gone too — the 7-ghost-hit end state
    node("ORPHAN", "chunk", null);
    index("ORPHAN");
    // (b) soft-deleted parent: edge survives, chunk stayed live
    node("DELETEDSRC", "source", "2026-01-02T00:00:00.000Z");
    node("STRANDED", "chunk", null);
    index("STRANDED");
    db.run(
      `INSERT INTO edges (src, dst, rel, origin, created_at)
       VALUES ('STRANDED', 'DELETEDSRC', 'part_of', 'direct', '2026-01-01T00:00:00.000Z')`
    );
    // (c) a healthy chunk under a live parent must be left alone
    node("LIVESRC", "source", null);
    node("HEALTHY", "chunk", null);
    index("HEALTHY");
    db.run(
      `INSERT INTO edges (src, dst, rel, origin, created_at)
       VALUES ('HEALTHY', 'LIVESRC', 'part_of', 'direct', '2026-01-01T00:00:00.000Z')`
    );
    db.run("DELETE FROM schema_migrations WHERE version = 2"); // re-run 002
    db.close();

    const store = openStore(ctx.dbPath, ctx.clock);
    const deletedAt = (id: string) =>
      store.get("SELECT deleted_at FROM nodes WHERE id = ?", id)!.deleted_at;
    const indexed = (id: string) =>
      store.get("SELECT 1 AS x FROM nodes_fts WHERE node_id = ?", id) !==
      undefined;

    expect(deletedAt("ORPHAN")).not.toBeNull();
    expect(indexed("ORPHAN")).toBe(false);
    // inherits the parent's timestamp so `restore <source>` brings it back
    expect(deletedAt("STRANDED")).toBe("2026-01-02T00:00:00.000Z");
    expect(indexed("STRANDED")).toBe(false);
    expect(deletedAt("HEALTHY")).toBeNull();
    expect(indexed("HEALTHY")).toBe(true);
    store.close();
  });

  it("T2.3 pragmas active", async () => {
    const ctx = makeUnmigratedContext();
    await runCommand(["stats"], ctx);

    // journal_mode = WAL persists in the file; visible from any connection
    const db = openDatabase(ctx.dbPath);
    expect(db.get("PRAGMA journal_mode")?.journal_mode).toBe("wal");
    db.close();

    // foreign_keys is connection-scoped: assert on the store's own connection
    const store = openStore(ctx.dbPath, ctx.clock);
    expect(store.get("PRAGMA foreign_keys")?.foreign_keys).toBe(1);
    store.close();
  });
});
