# Preserved template — temporal-proximity suggestion signal

Removed in Phase 2 of the nook-mem fork (it was hardcoded to `HEALTH_KINDS` and served the
health tracker's meal↔symptom correlation). Kept here per `SPEC_FORK.md` §6.2 as the template
for a future, kind-agnostic **"what was I working on around the same time"** signal — e.g. one
that correlates nodes by `occurred_at`/`created_at` proximity across all kinds (or a configured
subset) rather than the health set.

It read `suggest.windows` (`["same-day", "next-day"]`, also removed from `config.ts`) and
emitted `Candidate { src, dst, score, reason }` rows like the surviving `sharedTagCandidates`
and `ftsSimilarityCandidates` generators in `src/commands/suggest.ts`.

```ts
type Candidate = { src: string; dst: string; score: number; reason: string };

/** Calendar-day distance on occurred_at→created_at, canonical a.id < b.id. */
function temporalCandidates(db: Db, windows: string[]): Candidate[] {
  const marks = HEALTH_KINDS.map(() => "?").join(", ");
  const day = (alias: string) =>
    `julianday(date(COALESCE(${alias}.occurred_at, ${alias}.created_at)))`;
  const rows = db.all(
    `SELECT a.id AS src, b.id AS dst,
            CAST(ABS(${day("b")} - ${day("a")}) AS INTEGER) AS day_diff
     FROM nodes a
     JOIN nodes b ON a.id < b.id AND a.kind != b.kind
     WHERE a.kind IN (${marks}) AND b.kind IN (${marks})
       AND a.deleted_at IS NULL AND b.deleted_at IS NULL
       AND ABS(${day("b")} - ${day("a")}) <= 1
     ORDER BY a.id, b.id`,
    ...HEALTH_KINDS,
    ...HEALTH_KINDS
  );
  const out: Candidate[] = [];
  for (const r of rows) {
    const window = (r.day_diff as number) === 0 ? "same-day" : "next-day";
    if (!windows.includes(window)) continue;
    out.push({
      src: r.src as string,
      dst: r.dst as string,
      score: window === "same-day" ? 1.0 : 0.5,
      reason: `temporal-proximity:${window}`,
    });
  }
  return out;
}
```

To revive: drop the `HEALTH_KINDS` filter (or replace it with a config-driven kind set),
re-add a `suggest.windows` default to `config.ts`, and add the call back into the
`suggestCommand` aggregator's candidate list.
