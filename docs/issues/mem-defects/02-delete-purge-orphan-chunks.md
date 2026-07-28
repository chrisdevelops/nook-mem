> **Status: FIXED** — branch `fork/strip-tracker`, 2026-07-27. See **Resolution** at the end.

## Agent Brief

**Category:** bug
**Severity:** high — deleted content stays retrievable indefinitely; survives purge
**Affects:** `@nook/mem` v0.1.0 (`6c0e47c`), `src/commands/lifecycle.ts`

**Summary:** `mem delete <source>` soft-deletes only that node and removes only its own FTS
row. Its `chunk` children keep `deleted_at IS NULL` and stay in `nodes_fts`, so the deleted
document's text keeps coming back from `mem query`. Because the chunks are never marked
deleted, `purge` can never collect them — and once purge removes the parent, the `part_of`
edges go with it, leaving permanently parentless chunks that chunk-dedup can no longer
collapse. One purged 7-chunk document then returns **7 separate ghost hits**.

### Current behavior

```sh
export XDG_DATA_HOME=$(mktemp -d)

# a source that chunks cleanly: 40 punctuated paragraphs
python3 -c "
paras = [('Paragraph %d discusses zebrafish telemetry. ' % i) * 40 for i in range(40)]
print('\n\n'.join(paras))
" > /tmp/punct.txt

SID=$(mem add source --title "Zebrafish Doc" --payload '{"source_type":"article"}' \
        --body-stdin < /tmp/punct.txt | python3 -c 'import json,sys;print(json.load(sys.stdin)["id"])')

mem query "zebrafish telemetry" --human      # -> "Zebrafish Doc (5/7)" (chunk)  [correct]

mem delete "$SID"                            # -> {"id":"...","deleted_at":"..."}

mem query "zebrafish telemetry" --human      # -> STILL returns "Zebrafish Doc (5/7)"
```

Directly after the delete:

```
live chunks (deleted_at IS NULL): 7
rows in nodes_fts:                7
```

Then purge, which is where it becomes permanent:

```sh
mem purge --older-than 0                     # -> {"purged":1}   (the source only)
```

```
surviving nodes:            chunk|7
remaining part_of edges:    0
mem query "zebrafish telemetry"  ->  7 hits, one per orphan chunk
```

Before purge the orphans at least collapse to one hit (dedup still finds the parent id via
the surviving edge). After purge the edges are gone, so `dedupChunks` takes its
`parentOf.get(h.id) === undefined → return true` branch and every orphan is treated as its
own document. Deleting a source therefore makes recall _worse_ than leaving it.

### Root cause

`src/commands/lifecycle.ts:7` `deleteCommand` operates on a single id:

```ts
db.run(
  "UPDATE nodes SET deleted_at = ?, updated_at = ? WHERE id = ?",
  deletedAt,
  deletedAt,
  id
);
db.run("DELETE FROM nodes_fts WHERE node_id = ?", id);
```

There is no traversal of `edges WHERE rel = 'part_of' AND dst = id`. Chunks are declared
CLI-owned (`CONTEXT.md`: "CLI-created when a source body is ingested") — created
automatically on add, so they must also be reclaimed automatically on delete. Nothing else
in the system will ever do it: `purgeCommand` (`lifecycle.ts`) only considers rows with
`deleted_at IS NOT NULL`, which chunks never have.

### Desired behavior

1. **`delete` on a source cascades to its `part_of` children**: same `deleted_at` timestamp,
   same FTS-row removal, inside the existing transaction.
2. **`restore` on a source restores the chunks it cascaded to**, symmetrically, so restore
   remains the exact inverse of delete. Chunks re-enter `nodes_fts` via `ftsUpsert`.
3. **`purge` collects cascaded chunks** naturally once they carry `deleted_at`. A purged
   source must leave no `chunk` rows, no `part_of` edges, and no FTS rows behind.
4. **A one-off repair path for stores already carrying orphans.** Any store that has ever
   deleted a chunked source has ghosts in it now. Either a migration that soft-deletes
   chunks whose `part_of` target is missing or soft-deleted, or a documented SQL snippet in
   the PR. State which was chosen.

Cascade should follow the `part_of` edge rather than `kind = 'chunk'`, so it stays correct
if other CLI-owned children appear later. Restrict it to CLI-created children
(`origin = 'direct'` chunk edges) if user-authored `part_of` links — e.g. `note part_of
idea` — must not be swept up. **That distinction is the one real design question here:**
deleting an `idea` should almost certainly _not_ delete the notes filed under it, so a
blanket `part_of` cascade is wrong. Recommend cascading only to `dst`-side children whose
`kind = 'chunk'`, and saying so in a comment.

### Key interfaces

- `deleteCommand` / `restoreCommand` in `src/commands/lifecycle.ts` — cascade both.
- `purgeCommand` — no change expected; it becomes correct once chunks are marked.
- `src/migrations/` — add a repair migration if that route is taken.
- `dedupChunks` in `src/commands/query.ts` — no change; it stops seeing orphans. Worth
  considering a defensive skip for chunks with no `part_of` edge, but that is a band-aid,
  not the fix.

### Acceptance criteria

- [x] After `mem delete <source>`, `mem query` for text unique to that source returns `[]`.
- [x] After the delete, no `chunk` whose `part_of` target is that source has
      `deleted_at IS NULL`, and none remains in `nodes_fts`.
- [x] `mem restore <source>` brings back the source and all its chunks, and recall matches
      the pre-delete result exactly. Compared on `(id, title, snippet)` rather than the
      score float, which moves with the clock between the two calls.
- [x] After `mem delete <source>` then `mem purge --older-than 0`, zero `chunk` rows and
      zero `part_of` edges for that source remain, and recall returns `[]`.
      → `{"purged":8}` for a 7-chunk document, then an empty store.
- [x] Deleting an `idea` that has user-authored `note`s linked `part_of` does **not** delete
      those notes (guard against over-cascading). Asserted against the standard fixture,
      where the `part_of` children of `<id:1>` are `idea`s rather than `note`s — same guard,
      since the cascade keys on `kind = 'chunk'`, not on the child's kind being a note.
- [x] A store containing pre-existing orphan chunks is repaired by the chosen path, with a
      test that seeds an orphan and asserts it stops surfacing. → migration `002`, `T2.4`.

### Out of scope

- Hard-deleting on `delete` (the soft-delete + purge model stays).
- `purge.default_days` semantics.
- Re-chunking on body update — separate report (03).
- Export/import behavior for soft-deleted nodes (an export is deliberately a faithful copy).

### Reproduction confirmed

Yes — on v0.1.0 (`6c0e47c`) against a throwaway `XDG_DATA_HOME`, including the post-purge
7-ghost-hit end state. The snippet above is self-contained.

---

## Resolution

Fixed on branch `fork/strip-tracker` (2026-07-27).

**Cascade rule — the design question this report raised.** The cascade follows `part_of`
**and** `kind = 'chunk'`, as the report recommends. A blanket `part_of` cascade would be
wrong: `note part_of idea` is filing, not ownership, and deleting the idea must not take the
notes with it. That reasoning is recorded in a comment at the top of the new module.

**`src/chunks.ts`** (new) owns the whole chunk family — create, rebuild, cascade-delete,
cascade-restore — so `add`, `update`, and `delete` share one implementation and cannot drift
apart again (this report and 03 are the same drift).

- `deleteCommand` soft-deletes the chunk children with the **source's own timestamp** and
  drops their FTS rows, inside the existing transaction. A chunk already deleted on its own
  keeps its earlier timestamp.
- `restoreCommand` restores only chunks carrying exactly that timestamp, which makes restore
  the precise inverse: a chunk deleted separately beforehand stays deleted (tested).
- `purgeCommand` is unchanged and becomes correct once the chunks carry `deleted_at`.

**Repair path — chosen: a migration**, `src/migrations/002_orphan_chunks.sql`. It
soft-deletes every chunk with no _live_ `part_of` parent and clears its FTS row. Chunks whose
parent is itself soft-deleted **inherit the parent's `deleted_at`**, so `mem restore <source>`
still brings the family back exactly as the new cascade would. The rest are stamped with the
repair time (wall clock, not the injected clock — this is a one-off maintenance write).

One consequence worth flagging: a hand-created `mem add chunk` with no `part_of` edge is
indistinguishable from a post-purge orphan, so the migration sweeps it too. It is a soft
delete, recoverable with `mem restore`, and a chunk with no parent is unreachable as a
document either way.

**Verified** with the report's own snippet: after `delete`, `mem query` returns
`_no results_` with 0 live chunks and 0 FTS rows; after `purge --older-than 0`,
`{"purged":8}` and an empty store — no ghost hits.

**Tests:** four cases in `src/lifecycle.test.ts` (cascade, restore-is-inverse, purge,
separately-deleted chunk), the over-cascade guard on `idea`, and `T2.4` in
`src/migrations.test.ts` seeding a purged-parent orphan, a soft-deleted-parent orphan, and a
healthy chunk that must be left alone.
