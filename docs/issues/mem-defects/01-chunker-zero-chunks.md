> **Status: FIXED** — branch `fork/strip-tracker`, 2026-07-27. See **Resolution** at the end.

## Agent Brief

**Category:** bug
**Severity:** high — silently defeats chunk-granular recall for an entire class of source material
**Affects:** `@nook/mem` v0.1.0 (`6c0e47c`), `src/chunker.ts`, `src/commands/add.ts`

**Summary:** `chunkTranscript` can return a single piece far larger than the token budget,
because the sentence-boundary fallback has no word-boundary backstop. When it returns one
piece, `chunkSource` treats the source as "short enough not to chunk" and creates **zero**
chunks — so a 288 KB body is indexed as one FTS row. Real-world transcripts with sparse
punctuation instead produce wildly uneven chunks (74 bytes next to 88 KB from the same file).

### Current behavior

Two failure shapes from the same root cause.

**(a) No sentence punctuation → zero chunks.** YouTube auto-captions have no periods and
often no line breaks at all.

```sh
export XDG_DATA_HOME=$(mktemp -d)
python3 -c "print(' '.join('word%d' % i for i in range(30000)), end='')" > /tmp/nopunct.txt
wc -c /tmp/nopunct.txt          # 288889 bytes  ~72,000 est. tokens, budget is 3000

mem add source --title NOPUNCT --payload '{"source_type":"youtube"}' \
  --body-stdin < /tmp/nopunct.txt
```

Observed: `"chunks_created": 0`. The `nodes` table contains one `source` row and no
`chunk` rows. Expected: roughly 24 chunks at the 3000-token budget.

**(b) Sparse punctuation → chunks up to 7× budget, and a 74-byte chunk.** A real 215 KB
YouTube transcript (4 lines, mostly unpunctuated) yields 9 chunks whose bodies are:

```
32,375   74   88,519   34,424   8,010   22,235   16,761   320   12,291   (chars)
```

The budget is 3000 tokens ≈ 12,000 chars. Chunk 3 is ~22,000 estimated tokens; chunk 2 is
74 characters. Both are useless as retrieval and citation units — one is too big to read,
the other carries no context.

### Root cause

`src/chunker.ts:40` `splitSentences` splits on `/(?<=[.!?])\s+/`. With no match, `sentences`
is a one-element array, the packing loop's `current !== ""` guard never fires, and it returns
`[wholeText]` — a piece over budget. `chunkTranscript` maps that to a single chunk.

`src/commands/add.ts:35` then short-circuits:

```ts
const pieces = chunkTranscript(source.body, budget);
if (pieces.length <= 1) return 0;
```

That guard is correct only under an invariant `chunkTranscript` does not currently
guarantee: _every returned piece is within budget_. When the whole body comes back as one
over-budget piece, the guard reads it as "nothing to split" and no chunks are written.

`paragraphSpans` (`chunker.ts:17`) is not itself at fault — it correctly finds one span for
a single-line body. The missing piece is the final backstop below the sentence level.

### Desired behavior

1. **`chunkTranscript` guarantees every returned piece is ≤ budget** (except a single
   unbreakable token longer than the budget, which is unavoidable). Add a word-boundary
   split below `splitSentences`: any piece still over budget is packed greedily on
   whitespace runs, never mid-word. Preserve the existing exact-slice/round-trip property
   for the paragraph path.
2. **Case (a) yields ~ceil(tokens/budget) chunks**, not zero.
3. **`chunkSource`'s `pieces.length <= 1` guard becomes safe** because the invariant now
   holds. Worth an assertion or a comment recording the dependency either way.
4. Genuinely short sources (`tokens(body) <= budget`) keep returning one piece and zero
   chunks. That path is correct and must not change.

### Key interfaces

- `chunkTranscript(body, budgetTokens)` in `src/chunker.ts` — the only place that needs the
  new backstop. Signature unchanged.
- `splitSentences(text, budget)` — either gains the word-level fallback internally, or a
  sibling `splitWords` is added and `chunkTranscript` chains sentence → word.
- `chunkSource` in `src/commands/add.ts:28` — no logic change expected once the invariant
  holds.
- `chunk.budget_tokens` config — unchanged; this is not a tuning problem. Lowering the
  budget does not help, because the overflow is unbounded _relative_ to the budget.

### Acceptance criteria

- [x] A 30,000-word body with no `.`/`!`/`?` and no newlines produces `chunks_created > 1`,
      and every chunk's estimated tokens are ≤ `chunk.budget_tokens`.
      → 25 chunks, max 2999 est. tokens (`chunking.test.ts`, and the report's own snippet).
- [x] A body of one 50,000-char unpunctuated line produces chunks that all respect the
      budget, and concatenating them (in `position` order, allowing for whitespace joins)
      reproduces the input. → `T-C.7b`.
- [x] Existing paragraph-segmentation and speaker-turn tests (`chunker.test.ts`,
      `chunking.test.ts`) still pass unchanged — this adds a fallback tier, it does not
      change the paragraph path.
- [~] No chunk is emitted below a sane floor when a larger neighbour is available (the
  74-byte-chunk symptom). **Partially, deliberately.** The reported shape — a runt
  standing between two oversized splits — is fixed: an accumulation under 25% of budget
  is folded into the split that follows it (`T-C.9`). A _trailing_ remainder can still
  be small when its only neighbour is already at budget; merging it would breach the
  budget guarantee this issue exists to establish, so it is left as is.
- [x] A single word longer than the budget is emitted as its own over-budget chunk rather
      than looping or splitting mid-word. → `T-C.8`.

### Out of scope

- BM25 weights, seed cap, hop expansion, chunk dedup in `queryCommand`.
- Changing the `tokens()` estimator (`chars/4`); precision is explicitly not the contract.
- The `nodes_fts` schema.
- Re-chunking on update and cascade on delete — those are separate reports (03 and 02).
  This fix is a prerequisite for both being worth doing.

### Reproduction confirmed

Yes — both shapes, on v0.1.0 (`6c0e47c`) against a throwaway `XDG_DATA_HOME`. Case (a) is
deterministic from the snippet above and needs no external data.

---

## Resolution

Fixed on branch `fork/strip-tracker` (2026-07-27).

**`src/chunker.ts`** gains a third tier below sentence splitting. `splitWords` packs whole
words greedily on whitespace runs, emitting exact slices from first word char to last, so
rejoining the pieces on whitespace reproduces the input. `splitOversized` chains
sentence → word and is what `chunkTranscript` now calls for an over-budget paragraph, which
makes the "every returned piece is within budget" invariant real — so `chunkSource`'s
`pieces.length <= 1` guard means "no split needed" rather than "the split failed". A word
longer than the budget is emitted alone, over budget, rather than cut mid-word.

The runt fold is the one addition beyond the brief: an open accumulation under `RUNT_SHARE`
(25% of budget) is folded into the following oversized split rather than flushed as its own
chunk.

**Verified:** the case (a) snippet now reports `chunks_created: 25` (was 0), smallest chunk
919 chars, largest 2999 est. tokens. A synthetic case (b) — 4 lines, 235 KB, sparse
punctuation — gives 21 chunks, none over budget, against the reported
74-bytes-next-to-88 KB spread.

**Tests:** `T-C.7`, `T-C.7b`, `T-C.8`, `T-C.9` in `src/chunker.test.ts`, plus an end-to-end
unpunctuated source in `src/chunking.test.ts`. `T-C.1`–`T-C.6` unchanged and passing.
