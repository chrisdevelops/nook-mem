## Agent Brief

**Category:** enhancement
**Severity:** medium — blocks any repeatable sync from an external system of record
**Affects:** `@nook/mem` v0.1.0 (`6c0e47c`), `src/commands/add.ts`
**Related:** issue #2 (`mem merge <keep> <dupe>`) — that repairs duplicates after the fact;
this prevents them. They are complementary, and #2 is the right fallback if this is declined.
**Depends on:** reports 02 and 03 (chunk cascade on delete, re-chunk on update). Without those,
any upsert is built on a chunk layer that cannot be corrected, so land them first.

**Summary:** `mem add` has no dedupe key. Adding the same logical item twice creates two nodes
with two ULIDs, two tag sets, two edge sets, and two chunk families, with nothing linking them.
Any caller whose system of record lives outside `mem` — a content repository, a scraper, a
notes tree — therefore cannot re-run its ingest. There is no "make `mem` match this" operation,
only "append".

### Current behavior

```sh
export XDG_DATA_HOME=$(mktemp -d)
P='{"source_type":"youtube","url":"https://www.youtube.com/watch?v=7xTGNNLPyMI"}'
mem add source --title "Deep Dive into LLMs" --payload "$P" --body "..." # -> id A
mem add source --title "Deep Dive into LLMs" --payload "$P" --body "..." # -> id B, no warning
```

Two nodes, same `url`, no relationship between them. `mem query` now returns the document
twice, `suggest` will propose linking it to itself-by-another-id, and chunk dedup cannot help
because the chunk families have different parents.

Measured impact for the corpus that prompted this: a full load is 67 author `doc`s + 285
`source`s + 744 `chunk`s + 1029 edges in 32 seconds. Cheap enough to re-run constantly — that
is exactly what makes the absence of upsert costly. A second run doubles the graph.

### Why a caller-side ledger is not sufficient

The obvious workaround is for the caller to keep its own `url → node id` map and use
`mem update` for known ids. That is what a migrator will do in the meantime, but it has real
limits:

- It only works for a _single_ caller. The premise is one store shared by every agent on the
  machine (`CONTEXT.md`), so a second agent ingesting the same URL cannot know about the first
  agent's private ledger and will duplicate.
- The ledger is a second source of truth that can desync from the DB (deleted node, restored
  store, copied machine) with no way to detect it.
- `mem update` cannot fully express "make this node match this input": it takes
  `--payload-merge` rather than a payload replace, and tags need separate `tag`/`untag` calls
  with no way to compute the diff without first reading the node.

### Desired behavior — decision needed

**(A) Recommended: `mem add --dedupe-key <string>`.** When present, `add` looks for a live node
of the same kind whose dedupe key matches. Not found → normal create. Found → update it in place
(title, body, payload, tags, status, `occurred_at`) and return the existing id with an
`upserted: true` marker plus the same `chunks_created` / `links_created` reporting.

Key storage: a dedicated indexed column (`nodes.dedupe_key`, `UNIQUE(kind, dedupe_key)`) is the
honest option and makes the constraint enforceable by SQLite rather than by application logic.
A generated column over `json_extract(payload, '$.url')` would avoid a migration but only works
for kinds with a URL, which excludes `doc` and `note`. Recommend the explicit column — the
caller decides what identity means (a URL, a file path, a stable slug), and `mem` only enforces
uniqueness.

The interesting question is **replace vs. merge semantics for tags**. An upsert that only adds
tags can never remove one the caller dropped, so the store drifts. Recommend: with
`--dedupe-key`, tags are treated as the complete set and reconciled (add missing, remove
extra), and this is documented as the distinguishing behavior versus `mem tag`. Same question
applies to `--link`; recommend links are additive-only on upsert (removing edges a _different_
agent added would be destructive) and that this asymmetry is stated explicitly.

**(B) Alternative: `mem upsert <kind>` as its own command.** Identical mechanics, clearer
contract, no risk of changing `add`'s behavior — at the cost of a near-duplicate command
surface. Acceptable if (A)'s flag feels like it overloads `add`.

Either way, deleted nodes must not be silently resurrected: if the only match is soft-deleted,
either create fresh or fail with a clear error telling the caller to `restore` first. Pick one
and document it.

### Key interfaces

- `addCommand` / `AddArgs` in `src/commands/add.ts` — the lookup-then-branch, inside the
  existing transaction so a failed upsert rolls back wholly (matching the current `--link`
  failure semantics at `add.ts:113`).
- `src/migrations/` — a new migration for the column + unique index.
- `src/commands/portability.ts` — `export`/`import` must carry `dedupe_key`, and `import`'s
  "skip lines whose id already exists" rule needs a decision about a _different_ id carrying
  the _same_ dedupe key. Do not let import be the hole that reintroduces duplicates.
- `mem get` response shape — expose `dedupe_key` so a caller can verify identity without its
  own ledger.
- Chunk rebuild on the update branch — reuse whatever report 03 lands.

### Acceptance criteria

- [ ] Two `add`s with the same `--dedupe-key` and kind yield one node; the second returns the
      first's id with an upsert marker.
- [ ] The second add's title, body, payload, and `occurred_at` fully replace the first's.
- [ ] Tags are reconciled to the second add's set (dropped tags are removed) — or, if merge
      semantics are chosen instead, that is documented and tested as such.
- [ ] The upsert rebuilds the chunk layer for a changed body and leaves it untouched for an
      identical body (per report 03).
- [ ] The same dedupe key under a _different_ kind creates a separate node.
- [ ] `add` without `--dedupe-key` behaves exactly as today, including allowing genuine
      duplicates.
- [ ] A dedupe key matching only a soft-deleted node behaves per the documented choice, with a
      test either way.
- [ ] `export` → `import` into an empty store round-trips dedupe keys; importing a line whose
      dedupe key collides with an existing different id is handled per the documented rule and
      counted, not silently dropped.
- [ ] Re-running an identical bulk load of N items twice leaves exactly N nodes.

### Out of scope

- Fuzzy or content-hash-based duplicate _detection_ — this is exact-key identity only.
- Merging existing duplicates (issue #2).
- A sync/diff command that deletes `mem` nodes absent from a caller's input. Tempting for a
  mirror workflow, meaningfully more dangerous, and worth its own issue.
- Cross-kind identity.

### Reproduction confirmed

Yes — duplicate creation on v0.1.0 (`6c0e47c`); `add.ts` contains no lookup before insert.

---

## Resolution

Fixed on branch `fork/strip-tracker` (2026-07-30). Option **(A)** as recommended — `mem add
--dedupe-key <key>`, not a separate `mem upsert` command: the mechanics are identical and a
near-duplicate command surface is the larger cost. `add` without the flag is untouched, and its
response is byte-for-byte what it was.

**Decisions the report left open, with the calls made:**

| Question                    | Call                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------ |
| Key storage                 | Explicit `nodes.dedupe_key` + `UNIQUE(kind, dedupe_key)` (migration `003`), as recommended |
| Tags                        | Reconciled — the passed set is the complete set, dropped tags are removed                  |
| Links                       | Additive only; a repeated `--link` is a no-op, not `DUPLICATE_EDGE`                        |
| Key held by a deleted node  | `NOT_FOUND` naming the node to `mem restore`; never resurrected, never duplicated          |
| Import collision (diff. id) | Line skipped wholly and counted as `dedupe_conflicts`                                      |

**Identity spans deleted rows.** The unique index covers every row, so a soft-deleted node keeps
its claim on the key until restored or purged — that is what makes the refusal enforceable by
SQLite rather than by application logic. SQLite treats NULLs as distinct in a unique index, so
unkeyed nodes (everything written before `003`, and every `add` without the flag) are unaffected
and may still duplicate freely.

**The upsert is a replace, not a merge.** `update` takes `--payload-merge` because it patches;
an upsert states the finished state, so an omitted payload field is a removed field. The
`published_at → occurred_at` mirror (defect 05) re-fires on the new payload.

**Chunks.** An unchanged body is a no-op, so re-syncing an unmoved corpus reassigns no chunk ids;
a changed body goes through `rebuildSourceChunks` from report 03. A **title-only** change leaves
chunk titles (`<source title> (n/total)`) stale — deliberate, matching `update --title`, since
rebuilding for a display string would churn every id in the family.

**Verified against the report's own repro** on a throwaway `XDG_DATA_HOME`:

|                      | two adds, same payload           | store                            |
| -------------------- | -------------------------------- | -------------------------------- |
| no key (unchanged)   | two ids, no warning              | `{"source":2}`                   |
| `--dedupe-key <url>` | same id, second `upserted: true` | `{"source":1}`, `mem query` once |

Also verified that migration `003` applies to a store written by the previous commit, that its
keyless nodes keep `dedupe_key = null`, and that the deleted-node path errors and then succeeds
after `mem restore`.

**Tests** — `src/dedupe.test.ts` (11 new) plus `T9.6` in `src/portability.test.ts`, covering every
acceptance criterion above, and additionally: a failed upsert (bad `--link`) leaves the existing
node untouched, an empty `--dedupe-key` is `INVALID_ARGS`, and a 5-item bulk load run twice leaves
exactly 5 nodes with no stray chunks. Suite green: 140 tests, typecheck clean.

**Known gap, deliberately not closed.** There is no way to attach a dedupe key to a node that
already exists — `update` has no `--dedupe-key`. A caller that ingested before adopting keys
therefore duplicates its corpus once on the first keyed run; issue #2 (`mem merge <keep> <dupe>`)
remains the repair path, as the report's `Related` note anticipated. Adding `update --dedupe-key`
would close it and is a small change, but it is outside this report's acceptance criteria and
carries its own conflict semantics, so it is left as a follow-up.
