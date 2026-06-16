# Phase 1 — Remove the reports subsystem

**Prereq:** tree is green and committed. **Outcome:** reports gone; kind registry and the
suggestion engine still fully intact (all 23 kinds, `temporalCandidates` still present).

## Why this is first

Reports are the most self-contained piece. Removing them (and the tracker-kind tests that
only exist to exercise reports) shrinks the surface area before we touch the suggestion
engine, fixture, and kinds. Nothing here references the kind registry, so it can't break it.

## Changes

### 1. Delete the reports directory

Delete `src/reports/` entirely:

```
src/reports/finance.ts
src/reports/health-correlations.ts
src/reports/medical-history.ts
src/reports/tasks.ts
src/reports/index.ts
src/reports/shared.ts
```

(There is **no** `src/commands/report.ts` — dispatch lives in `reports/index.ts`.)

### 2. Unwire report dispatch in `src/run-command.ts`

- Remove the import: `import { reportCommand } from "./reports";` (~line 21).
- Remove the entire `cli.command("report <name>", …)` block (~lines 319–347), including its
  `--since`, `--month`, `--project`, `--human` options and the `reportCommand(...)` call.
- Remove any `report`-related help text.
- **Leave the `suggest [action]` command (~lines 269–305) and its imports untouched.**

### 3. Delete report test files

```
src/report.test.ts
src/report-finance.test.ts
src/report-health.test.ts
src/report-tasks.test.ts
```

### 4. Delete tracker-kind tests that drive reports

These call `runCommand(["report", "medical-history"], …)` and only exist for tracker kinds:

```
src/medication.test.ts
src/measurement.test.ts
src/wellness-kinds.test.ts
```

### 5. Remove the `reportJson()` helper from `src/testing.ts`

It's at ~lines 52–63 (`export async function reportJson(...)`). After deleting the report
tests nothing imports it. **Do not touch `seedStandardGraph()` or any other helper this phase.**

## Do NOT (this phase)

- Touch any file under `src/kinds/` (registry stays at 23).
- Touch `src/commands/suggest.ts` (temporal signal stays for now).
- Touch the fixture nodes in `seedStandardGraph()`.
- Touch `src/config.ts` (`suggest.windows` is removed in Phase 2).

## Verify

```bash
bun run typecheck            # clean — catches the dangling reports import
bun run test                 # green — only the deleted tests are gone
grep -rn "reports\|reportCommand\|reportJson" src --include="*.ts"   # no live references
```

`mem report ...` should no longer be a registered command (it will error as unknown).

## Commit

```
git checkout -b fork/phase-1-remove-reports   # if not already on a fork branch
git commit -am "refactor(fork): remove reports subsystem and tracker/report tests"
```
