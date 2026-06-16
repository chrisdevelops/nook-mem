# Phase 3 — Rewrite the test fixture onto surviving kinds

**Prereq:** Phase 2 committed green. **Outcome:** `seedStandardGraph()` and every test that
depends on it run on the 6 surviving kinds (`note/idea/insight/source/doc/chunk`) — _while the
17 doomed kinds still exist_, so the new fixture is validated against a live registry. This is
the load-bearing phase; the rest is mechanical once it's done.

## Why before deleting kinds

If we deleted kinds first, the fixture's `add` calls would fail with unknown-kind and every
dependent test would go red at once, with no green baseline to diff against. Rewriting the
fixture while the old kinds still register lets us land the new fixture and fix assertions
with the registry fully working, then delete the now-unused kinds cleanly in Phase 4.

## The current fixture (`src/testing.ts`, `seedStandardGraph()`, ~lines 69–146)

8 nodes (id:1–8) — kinds in **bold** are deleted in Phase 4:

| id  | kind                                         | notable                                            | edges         |
| --- | -------------------------------------------- | -------------------------------------------------- | ------------- |
| 1   | **project** "Safekeep Recovery App"          | status active, tag `client/safekeep`               | —             |
| 2   | **task** "Ship Safekeep v1"                  | status open, due_at, priority high                 | `part_of` → 1 |
| 3   | **task** "Invoice Safekeep milestone 1"      | status done (terminal)                             | `part_of` → 1 |
| 4   | **person** "Melinda"                         | relation client                                    | —             |
| 5   | note "Square delayed capture gotchas"        | distinctive body                                   | `about` → 4   |
| 6   | **meal** "Breakfast"                         | tag `health/food`, occurred_at 2026-01-01T08:00    | —             |
| 7   | **symptom** "Headache"                       | tag `health/symptom`, occurred_at 2026-01-01T14:00 | —             |
| 8   | **transaction** "Safekeep milestone payment" | amount 2500                                        | —             |

Only id:5 (note) survives as-is.

## Target fixture — map each behavior onto a surviving kind

Keep **8 nodes and the same id numbering** where possible to minimize assertion churn. Keep
the three edges (`part_of`, `part_of`, `about`). Suggested mapping (verify exact `idea`
statuses by reading `src/kinds/idea.ts` — expected `raw→exploring→committed→shelved`, terminal
likely `shelved`):

| id  | new kind                                       | purpose (replaces)                                   | edges              |
| --- | ---------------------------------------------- | ---------------------------------------------------- | ------------------ |
| 1   | `idea` "..." status `exploring` (non-terminal) | anchor (was project)                                 | —                  |
| 2   | `note` "..."                                   | non-terminal child (was open task)                   | `part_of` → 1      |
| 3   | `idea` "..." status `shelved` (terminal)       | terminal-state exclusion (was done task)             | `part_of` → 1      |
| 4   | `note` / `idea`                                | `about` target (was person)                          | —                  |
| 5   | `note` "...capture..." distinctive body        | FTS body match (unchanged)                           | `about` → 4        |
| 6   | `source` "..."                                 | provenance + tag `topic/agents` (was meal)           | —                  |
| 7   | `insight` "..."                                | `derived_from` → 6; tag `topic/agents` (was symptom) | `derived_from` → 6 |
| 8   | `chunk` position 0                             | chunk-dedup + `part_of` → 6 (was transaction)        | `part_of` → 6      |

Notes on the mapping:

- **Status / terminal exclusion** (old open vs done task): use `idea` with one non-terminal
  and one terminal status, so "terminal hidden by default" tests still have teeth.
- **Tag overlap** (old `health/food`/`health/symptom`): give two nodes the shared neutral tag
  `topic/agents` (and use `topic/sqlite` elsewhere) so shared-tag suggestion + `related`
  weak-link `via:["shared-tag:topic/agents"]` assertions still fire.
- **Provenance + chunk dedup**: a `source` (id:6) with a `chunk` (id:8) `part_of` it and an
  `insight` (id:7) `derived_from` it exercises chunk dedup in query and `derived_from` traversal.

Adjust the exact mapping if a dependent assertion is cleaner with a different shape — the
constraint is that each behavior below stays covered.

## Update dependent tests

All seven importers of `seedStandardGraph` need assertion updates. Known hotspots from the
trace (search each file for the old kind names, ids, tags, and counts):

- **`src/query.test.ts`** — T8.2 (`--kind task` → use a surviving kind, e.g. `--kind note`),
  T8.3 (`--tag health/food` → `topic/agents`; id:6 expectations), T8.4 (done-task hidden →
  shelved-idea hidden), T8.5 (delete id:5 note — likely unchanged), T8.10 (`--kind task
--status open` and `--kind meal` listings → surviving kinds/statuses).
- **`src/graph.test.ts`** — T11.1 (note→person expansion → note→id:4), T12.1 (`related id:1`
  neighbors = ids 2,3), T12.3 (shared-tag weak link `via` string → `shared-tag:topic/agents`),
  T12.4 (delete id:5 as root).
- **`src/edges.test.ts`** — T5.5 (link a new note `part_of`→id:1, `about`→id:4), **T5.7
  asserts `COUNT(*) = 8`** (keep 8 nodes!), T7.1–T7.5 (operate on seeded ids).
- **`src/suggest.test.ts`** — re-point shared-tag/FTS expectations at the new tags/bodies.
- **`src/lifecycle.test.ts`**, **`src/portability.test.ts`**, **`src/wikilinks.test.ts`** —
  search for old kind names / ids / tags and update; portability round-trip just needs the
  fixture to load.

## Entanglement note (decided during execution: Path B)

The `project` **archival cascade** in `update.ts` is exercised by `T7.5` via the standard
graph, and `T8.4`/`T11.3` touch archived-project behavior — so the cascade could not be left
for Phase 4 without breaking the fixture rewrite. It was therefore removed **in this phase**:
the cascade block is stripped from `update.ts`, `T7.5` is deleted, and `T11.3` is converted to
an `idea`/`shelved` closed hub. Phase 4's update.ts step is consequently already done.

`add.test.ts` is **not** touched here: it independently uses `task`/`transaction`/`event`
(which still exist in Phase 3) and stays green; it is retargeted in Phase 4 alongside the kind
deletions (see phase-4 §5b).

## Do NOT (this phase)

- Delete any `src/kinds/*.ts` file or edit `src/kinds/index.ts` — kinds stay at 23.
- Touch `src/kinds.test.ts` — its `ALL_KINDS` is still 23 and must still pass.

## Verify

```bash
bun run typecheck
bun run test                 # green — every fixture-dependent suite updated
grep -rn "health/food\|health/symptom\|\"meal\"\|\"symptom\"\|\"project\"\|\"task\"\|\"person\"\|\"transaction\"" src --include="*.test.ts" src/testing.ts
```

The grep should return nothing in `testing.ts` and the engine test files (tracker kind names
gone from the fixture and its consumers).

## Commit

```
git commit -am "refactor(fork): rewrite seedStandardGraph onto surviving kinds; update engine tests"
```
