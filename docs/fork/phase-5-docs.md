# Phase 5 — Documentation

**Prereq:** Phase 4 committed green (registry is 6 kinds). **Outcome:** docs describe the
6-kind agent-memory layer; the original tracker spec/contract docs are archived with a clear
"do not use to guide the fork" banner. No source/test changes.

## Changes

### 1. Archive `docs/SPEC.md` and `docs/TDD.md`

Per the user decision, these stay as reference for the original architecture but must clearly
signal they should not guide the fork.

- Move both into `docs/archive/` (e.g. `docs/archive/SPEC.md`, `docs/archive/TDD.md`).
- Prepend a banner to the top of each:
  > **⚠️ ARCHIVED — describes the original `nook-kb` health/finance tracker architecture
  > (23 kinds + reports). It does NOT reflect the `nook-mem` fork. Do not use it to guide
  > implementation or refactoring — see [`../SPEC_FORK.md`](../SPEC_FORK.md) and
  > [`../fork/README.md`](../fork/README.md).**
- Fix any now-broken relative links in the moved files only as needed (they're archived, so
  light-touch is fine).

### 2. `README.md`

- Drop tracker examples: the `mem add meal …` example (~lines 52–53) and the
  `mem report <name> # medical-history | finance | tasks | health-correlations` line (~lines 35–36).
- Show the agent-memory primitives instead: `note`, `idea`, `insight`, `source` usage (mirror
  the call sequences in `SPEC_FORK.md` §9.6).
- Update the kinds listing to the 6 kinds and the relations listing to the 8 kept relations
  (`references, relates_to, derived_from, about, part_of, blocks, follows, evidences`).

### 3. `CLAUDE.md`

- The lines that name `docs/SPEC.md` as "the product spec" and `docs/TDD.md` as its
  "contract-test companion" must repoint to `docs/SPEC_FORK.md` (and note the archive at
  `docs/archive/`).

### 4. `CONTEXT.md`

- Remove the tracker kind definitions: **Mood** (~lines 14–16), **Medication** (~lines 25–27),
  **Measurement** (~lines 29–31), and any other tracker/health/finance/report behavior.
- Ensure the remaining domain language describes the 6-kind memory layer.

## Final verification (spec §10)

```bash
bun run typecheck                                    # clean
bun run test                                         # green
bun run dev kinds                                    # exactly: note, idea, insight, source, doc, chunk
bun run dev add meal --title x                       # errors unknown-kind
bun run dev suggest                                  # candidates from tag overlap + FTS, no HEALTH_KINDS
grep -rn "HEALTH_KINDS\|temporalCandidates\|reports\|medical\|finance\|\bmeal\b" src --include="*.ts"
                                                     # only intended residue (comments / preserved template)
# portability export → import round-trips (see portability.test.ts for the exact CLI)
```

Where a behavior can't be asserted yet (e.g. "is the 6-kind vocabulary the right filing
guidance?"), note it and tune against real agent usage rather than asserting confidence now.

## Commit

```
git commit -am "docs(fork): archive original SPEC/TDD; rewrite README/CLAUDE/CONTEXT for 6-kind layer"
```

## Wrap-up

This completes the fork. Consider tagging a release (e.g. `nook-mem v0.1.0`) and updating any
install/skill wiring so the agent discovers the 6-kind vocabulary via `mem kinds`.
