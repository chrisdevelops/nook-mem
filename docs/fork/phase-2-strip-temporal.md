# Phase 2 — Remove the temporal suggestion signal + dead config

**Prereq:** Phase 1 committed green. **Outcome:** the suggestion engine runs on its two
general-purpose signals (shared-tag, FTS-similarity); the health-shaped temporal signal and
its config are gone. Kinds still 23.

## Background

`src/commands/suggest.ts` has three candidate generators:

- `temporalCandidates(db, windows)` (~lines 11–39) — hardcoded to `HEALTH_KINDS`, correlates
  same-day/next-day nodes. **Health-shaped → remove.**
- `sharedTagCandidates(db)` (~lines 42–60) — tag overlap. **Keep.**
- `ftsSimilarityCandidates(db)` (~lines 69–127) — FTS "more like this", already excludes
  `chunk`. **Keep.**

The aggregator `suggestCommand(db, ctx, config, limit)` (~lines 143–184) reads
`config.get("suggest.windows")` (~line 149) and calls all three. `suggest.windows` is defined
in `src/config.ts` (~line 10: `"suggest.windows": ["same-day", "next-day"]`). After Phase 1
deleted the health-correlations report, `temporalCandidates` is its only remaining consumer.

## Changes

### 1. `src/commands/suggest.ts`

- Delete the `temporalCandidates()` function (~lines 11–39).
- Remove the `HEALTH_KINDS` import (~line 5: `import { HEALTH_KINDS } from "../kinds";`).
- In `suggestCommand()`: remove the `const windows = config.get("suggest.windows") as string[];`
  line (~149) and the `temporalCandidates(...)` call; the merged candidate list now combines
  only `sharedTagCandidates(db)` + `ftsSimilarityCandidates(db)`.

### 2. Preserve the temporal logic (spec §6.2)

Before deleting, copy the `temporalCandidates` source into a new file
`docs/fork/temporal-signal-template.md` as a fenced code block with a one-paragraph header
explaining it's the template for a future "what was I working on around the same time" signal.

### 3. `src/config.ts`

- Remove the `"suggest.windows": ["same-day", "next-day"]` default (~line 10). It now has no
  consumers. `src/config.test.ts` does not assert on it (confirmed), so no test change needed
  there — but re-run to be sure.

### 4. `src/suggest.test.ts`

- This test seeds `seedStandardGraph()` (still the old tracker fixture this phase). The
  `meal` (id:6) / `symptom` (id:7) nodes share `2026-01-01` occurred_at and previously
  produced a temporal candidate. Find and remove/adjust any assertion that expects a
  temporal-proximity suggestion or inspects temporal scoring.
- **Keep** assertions about shared-tag candidates (e.g. the `health/food` tag overlap) and FTS
  similarity — those signals are unchanged and the fixture still has the tracker kinds.

## Do NOT (this phase)

- Touch `src/kinds/` or `seedStandardGraph()`'s nodes (both happen in Phases 3–4).
- Remove the `HEALTH_KINDS` export from `kinds/index.ts` yet — that's Phase 4. After this
  phase it simply has no live consumers.

## Verify

```bash
bun run typecheck
bun run test
grep -rn "temporalCandidates\|suggest.windows" src --include="*.ts"   # nothing
grep -rn "HEALTH_KINDS" src --include="*.ts"                          # only the export in kinds/index.ts
```

Sanity-check `mem suggest` still emits candidates from a tag-overlapping / text-similar corpus.

## Commit

```
git commit -am "refactor(fork): drop temporal suggestion signal and dead suggest.windows config"
```
