> **Status: FIXED** — branch `fork/strip-tracker`, 2026-07-27. See **Resolution** at the end.

## Agent Brief

**Category:** bug
**Severity:** high — recall returns text the source demonstrably no longer contains
**Affects:** `@nook/mem` v0.1.0 (`6c0e47c`), `src/commands/update.ts`

**Summary:** `mem update <source> --body` rewrites the source body and re-indexes the
source's own FTS row, but leaves the chunks created at add time untouched. The chunks keep
the old text, stay in `nodes_fts`, and keep winning recall (chunk hits outrank their parent
by design). The store then answers queries with content that exists nowhere in the source.

### Current behavior

```sh
export XDG_DATA_HOME=$(mktemp -d)

SID=$(mem add source --title "Update Test" --payload '{"source_type":"article"}' \
  --body "$(python3 -c "print('\n\n'.join(['Alpha sentence about pelicans. '*40 for _ in range(40)]))")" \
  | python3 -c 'import json,sys;print(json.load(sys.stdin)["id"])')
# chunks: 5, all containing "pelicans"

mem update "$SID" \
  --body "$(python3 -c "print('\n\n'.join(['Beta sentence about narwhals. '*40 for _ in range(40)]))")"

mem query "pelicans" --human
# -> - **Update Test (1/5)** (chunk, ...) — Alpha sentence about <b>pelicans</b>. ...
```

Chunk state after the update:

```
chunks: 5    containing "pelican" (stale): 5    containing "narwhal" (fresh): 0
```

So the source body says narwhals, and the store retrieves pelicans. Querying `"narwhals"`
finds only the coarse source-level row, while the fine-grained index still describes the
replaced content.

### Root cause

`src/commands/update.ts` writes the new body and re-indexes exactly one node:

```ts
const body = args.body ?? (row.body as string); // update.ts:68
db.run(`UPDATE nodes SET title = ?, body = ?, ...`); // update.ts:83
ftsUpsert(db, { id, title, body }, nodeTags(db, id)); // update.ts:93  — T4.2 re-index
```

Chunk creation lives only in `chunkSource`, called from the add path
(`src/commands/add.ts:126`). `update` has no equivalent, and no comment records that the
chunk layer is now stale. Both symmetry gaps compound: `add` creates chunks, `update`
ignores them, `delete` ignores them (report 02).

### Desired behavior

1. **A body change on a `source` re-chunks it**, inside the existing transaction: drop the
   current `part_of` chunk children (rows, their edges, their FTS rows), then re-run
   `chunkSource` on the new body.
2. **The response reports it**, mirroring add's `chunks_created` — e.g. `chunks_created`
   plus `chunks_removed`, so a caller can verify the layer was rebuilt.
3. **A no-body update does nothing to chunks.** `--title` / `--payload-merge` / `--status`
   alone must not churn the chunk layer or its ids.
4. **An unchanged body is a no-op.** If `args.body` equals the stored body, skip the rebuild
   rather than reassigning new chunk ids — otherwise a re-sync that touches every source
   invalidates every chunk id and every edge pointing at one.
5. Chunk ids are not stable across a real rebuild. If anything is expected to hold
   references to chunk ids (an `insight` linked `derived_from` a specific chunk is the
   obvious case), say so in the PR — the honest answer may be that such edges are
   collateral and callers must re-link. Worth deciding deliberately rather than by accident.

Reuse `chunkSource` rather than reimplementing; consider lifting it out of
`src/commands/add.ts` into `src/chunker.ts` or a small shared module so add and update
cannot drift.

### Key interfaces

- `updateCommand` in `src/commands/update.ts` — the rebuild, guarded on
  `args.body !== undefined && args.body !== row.body` and `row.kind === 'source'`.
- `chunkSource` in `src/commands/add.ts:28` — extract for shared use.
- Update's response shape — add the chunk counters.
- `config.get("chunk.budget_tokens")` — `updateCommand` currently receives no `Config`;
  it will need one (add's signature already takes it).

### Acceptance criteria

- [x] `update --body` on a chunked source leaves zero chunks containing only old text, and
      the new chunks' concatenation matches the new body.
- [x] Querying a term unique to the replaced body returns `[]`.
- [x] Querying a term unique to the new body returns a chunk hit, not just the source row.
- [x] `update --title` (no `--body`) leaves chunk ids and bodies byte-identical. Note that
      chunk _titles_ still read `<old title> (n/total)` afterwards — out of scope here, and
      worth its own issue if the display staleness matters.
- [x] `update --body <same body>` is a no-op: chunk ids unchanged.
- [x] A body change that crosses the budget downward (long → short) removes the chunk layer
      entirely, matching what `add` would have produced for that body.
- [x] The update response reports chunks created/removed. → `chunks_created` /
      `chunks_removed`, present whenever `--body` was passed, so `0`/`0` reads as a
      confirmed no-op rather than a silent skip.

### Out of scope

- Non-`source` kinds (only `source` auto-chunks).
- The chunking algorithm itself — report 01. **Order matters: land 01 first**, or update
  will faithfully rebuild an equally broken chunk layer.
- Cascade on delete/purge — report 02.
- Wikilink re-resolution on body change, which already works.

### Reproduction confirmed

Yes — on v0.1.0 (`6c0e47c`) against a throwaway `XDG_DATA_HOME`. Self-contained snippet.

---

## Resolution

Fixed on branch `fork/strip-tracker` (2026-07-27), after 01 as the report instructs.

`chunkSource` was lifted out of `src/commands/add.ts` into a new **`src/chunks.ts`** that owns
the chunk family end to end (`createSourceChunks`, `rebuildSourceChunks`,
`removeSourceChunks`, and the delete/restore cascades from report 02). Add, update, and delete
now share one implementation, which is the actual fix for the drift this report and 02 both
describe.

`updateCommand` takes a `Config` (matching `add`'s signature) and rebuilds the layer inside
the existing transaction, guarded on `row.kind === "source" && args.body !== undefined &&
body !== row.body`. `removeSourceChunks` deletes each chunk's edges, tags, suggestions, FTS
row, and node row — the same cascade `purge` performs.

**Chunk id stability — the question the report asked to decide deliberately.** Ids are _not_
stable across a rebuild, and any edge pointing at an old chunk (an `insight` linked
`derived_from` a specific segment) goes with it. Chunks are a derived index, not a citation
anchor: link `derived_from` the _source_ when the reference must survive a body change. This
is stated in `CONTEXT.md` under **Chunk** and in the CHANGELOG under a breaking heading.

**Verified** with the report's snippet: `{'chunks_created': 5, 'chunks_removed': 5}`,
`stale(pelican): 0`, `fresh(narwhal): 5`; `mem query "pelicans"` → `_no results_`,
`mem query "narwhals"` → a chunk hit. A title-only update returns no chunk counters and
leaves ids identical.

**Tests:** four cases in `src/chunking.test.ts` — re-chunk, title-only untouched,
identical-body no-op, long → short teardown.
