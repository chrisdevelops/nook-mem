# nook-mem Fork — Phased Execution Guide

This directory drives the refactor of `nook-kb-lite` (a fork of `chrisdevelops/nook-kb`
v0.5.1) from a 23-kind personal health/finance tracker into a lean **6-kind agent-memory
layer** (`note`, `idea`, `insight`, `source`, `doc`, `chunk`), with the reports subsystem
removed entirely.

- **Authoritative design:** [`../SPEC_FORK.md`](../SPEC_FORK.md). Read it first.
- **Original architecture (do NOT use to guide the fork):** `../SPEC.md` and `../TDD.md` are
  archived in Phase 5.

## The engine is off-limits

The graph/recall engine stays untouched: `sqlite.ts`, `migrations/`, `commands/query.ts`,
`related.ts`, `edges.ts`, `relations.ts` (all 8 relations kept), `wikilinks.ts`, `chunker.ts`,
`fts.ts`, `store.ts`, and `commands/{add,get,lifecycle,link,tag,kinds,stats,portability}.ts`.
The one exception is the `project`-kind cascade in `commands/update.ts`, removed in Phase 4.

## The cardinal rule: green between phases

Each phase is a **separate clean session** and must end with:

```bash
bun run typecheck   # clean
bun run test        # green
```

then a commit. The next session starts from a green tree. **Do not start a phase before the
previous one is committed green.**

## Why this order

The only hard constraint is the kind registry: deleting a kind breaks everything that still
references it. So we strip consumers first and shrink the registry **last**.

| Phase | File                                                       | Outcome                                                 | Kinds |
| ----- | ---------------------------------------------------------- | ------------------------------------------------------- | ----- |
| 1     | [`phase-1-remove-reports.md`](phase-1-remove-reports.md)   | Reports subsystem + tracker/report tests deleted        | 23    |
| 2     | [`phase-2-strip-temporal.md`](phase-2-strip-temporal.md)   | Temporal suggestion signal + dead config removed        | 23    |
| 3     | [`phase-3-rewrite-fixture.md`](phase-3-rewrite-fixture.md) | Test fixture rewritten onto surviving kinds             | 23    |
| 4     | [`phase-4-shrink-registry.md`](phase-4-shrink-registry.md) | 17 kind files deleted, registry shrunk, cascade removed | **6** |
| 5     | [`phase-5-docs.md`](phase-5-docs.md)                       | Docs archived/rewritten                                 | 6     |

After Phase 3, the 17 doomed kinds are referenced only by the registry and `kinds.test.ts`,
so Phase 4's deletion is clean and stays green.

## Stack

Bun + Vitest. `bun run test` → `vitest run`. `bun run typecheck` → `tsc --noEmit`.
