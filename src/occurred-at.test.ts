import { describe, expect, it } from "vitest";
import { runCommand } from "./run-command";
import { makeTestContext } from "./testing";

const json = (out: string) => JSON.parse(out);

async function addSource(
  ctx: ReturnType<typeof makeTestContext>,
  title: string,
  payload: string
) {
  return runCommand(
    ["add", "source", "--title", title, "--payload", payload],
    ctx
  );
}

describe("source occurred_at mirrors published_at (defect 05)", () => {
  it("published_at lands in occurred_at on add", async () => {
    const ctx = makeTestContext();

    const res = await addSource(
      ctx,
      "OCC",
      '{"source_type":"article","published_at":"2024-01-01"}'
    );

    expect(res.exitCode).toBe(0);
    expect(json(res.stdout).occurred_at).toBe("2024-01-01");
  });

  it("no published_at leaves occurred_at null", async () => {
    const ctx = makeTestContext();
    const res = await addSource(ctx, "OCC", '{"source_type":"article"}');
    expect(json(res.stdout).occurred_at).toBeNull();
  });

  it("update re-fires the mirror, and null clears it", async () => {
    const ctx = makeTestContext();
    const { id } = json(
      (
        await addSource(
          ctx,
          "OCC",
          '{"source_type":"article","published_at":"2024-01-01"}'
        )
      ).stdout
    );

    const moved = await runCommand(
      ["update", id, "--payload-merge", '{"published_at":"2025-06-01"}'],
      ctx
    );
    expect(json(moved.stdout).occurred_at).toBe("2025-06-01");

    const cleared = await runCommand(
      ["update", id, "--payload-merge", '{"published_at":null}'],
      ctx
    );
    expect(json(cleared.stdout).occurred_at).toBeNull();
  });

  it("--occurred-at is rejected on add and update, naming published_at", async () => {
    const ctx = makeTestContext();

    const added = await runCommand(
      [
        "add",
        "source",
        "--title",
        "OCC",
        "--payload",
        '{"source_type":"article"}',
        "--occurred-at",
        "2024-01-01",
      ],
      ctx
    );
    expect(added.exitCode).toBe(1);
    const err = json(added.stderr).error;
    expect(err.code).toBe("INVALID_ARGS");
    expect(err.message).toContain("published_at");

    const { id } = json(
      (await addSource(ctx, "OCC", '{"source_type":"article"}')).stdout
    );
    const updated = await runCommand(
      ["update", id, "--occurred-at", "2024-01-01"],
      ctx
    );
    expect(updated.exitCode).toBe(1);
    expect(json(updated.stderr).error.code).toBe("INVALID_ARGS");
  });

  it("published_at must be an ISO-8601 date or date-time", async () => {
    const ctx = makeTestContext();

    for (const bad of ["2024", "20240101", "05/01/2026", "last tuesday"]) {
      const res = await addSource(
        ctx,
        "BAD",
        JSON.stringify({ source_type: "article", published_at: bad })
      );
      expect(res.exitCode).toBe(1);
      const err = json(res.stderr).error;
      expect(err.code).toBe("VALIDATION_FAILED");
      expect(err.message).toContain("published_at");
    }

    for (const good of [
      "2024-01-01",
      "2024-01-01T09:30:00Z",
      "2024-01-01T09:30:00.500Z",
      "2024-01-01T09:30:00+02:00",
    ]) {
      const res = await addSource(
        ctx,
        "GOOD",
        JSON.stringify({ source_type: "article", published_at: good })
      );
      expect(res.exitCode).toBe(0);
      expect(json(res.stdout).occurred_at).toBe(good);
    }
  });

  it("published_at drives listing order and --since/--until", async () => {
    const ctx = makeTestContext();
    const old = json(
      (
        await addSource(
          ctx,
          "Old talk",
          '{"source_type":"article","published_at":"2024-01-01"}'
        )
      ).stdout
    );
    const recent = json(
      (
        await addSource(
          ctx,
          "Recent talk",
          '{"source_type":"article","published_at":"2025-01-01"}'
        )
      ).stdout
    );

    const listed = json(
      (await runCommand(["query", "--kind", "source"], ctx)).stdout
    );
    expect(listed.map((h: { id: string }) => h.id)).toEqual([
      recent.id,
      old.id,
    ]);

    const windowed = json(
      (
        await runCommand(
          ["query", "talk", "--since", "2024-06-01", "--until", "2025-06-01"],
          ctx
        )
      ).stdout
    );
    expect(windowed.map((h: { id: string }) => h.id)).toEqual([recent.id]);
  });
});
