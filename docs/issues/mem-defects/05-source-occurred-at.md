> **Status: FIXED** — branch `fork/strip-tracker`, 2026-07-27. See **Resolution** at the end.

## Agent Brief

**Category:** bug
**Severity:** medium — every imported source scores as equally recent; the mirror mechanism is dead code
**Affects:** `@nook/mem` v0.1.0 (`6c0e47c`), `src/kinds/source.ts`

**Summary:** `KindDef.occurredAtSource` exists, is implemented in both `add` and `update`, and
is documented in `SPEC §3.1` as a CLI invariant — but **no kind in the fork sets it**. `source`
is the kind it was built for: adding a source with `published_at: "2025-02-05"` leaves
`occurred_at: NULL`, so query's 30-day-half-life recency term falls back to `created_at` and
scores the node by _import_ time. Backfill a decade of material in one afternoon and every item
looks equally fresh; genuine recency ranking is unavailable.

### Current behavior

```sh
export XDG_DATA_HOME=$(mktemp -d)
mem add source --title "OCC" --payload '{"source_type":"article","published_at":"2024-01-01"}'
# -> "occurred_at": null      (expected: mirrored from published_at)
```

Confirming the mechanism is unused anywhere:

```sh
grep -rn "occurredAtSource" src/ | grep -v test
# src/commands/add.ts:78,82,86      — consumes it
# src/commands/update.ts:46,49,73,76 — consumes it
# src/kinds/kind.ts:16              — declares it
# ...and no src/kinds/*.ts sets it
```

So three consumption sites and a documented invariant guard a field that is never populated.

The immediate consequence is in `recencyDecay` (`src/commands/query.ts`), which reads
`COALESCE(occurred_at, created_at)`, and in listing mode, which orders by the same expression.
A 2016 article imported today sorts alongside one published this morning.

### Desired behavior

1. **`source` sets `occurredAtSource: "published_at"`.** Add and update then mirror it
   automatically, and an update that changes `published_at` re-fires the mirror — both paths
   already implemented.
2. When `published_at` is absent, `occurred_at` stays `NULL` and `created_at` remains the
   fallback. That is the documented behavior for an optional source field.
3. `published_at` is a bare `Type.String()` today, so `"2024"`, `"20240101"`, and a full ISO
   timestamp all validate and all land in `occurred_at`, which is compared as text against ISO
   strings in `--since` / `--until` and parsed by `Date.parse` in `recencyDecay`.
   `"20240101"` parses as an invalid date and `"2024"` sorts before every ISO string.
   **Decide and document one of:** (a) tighten `published_at` to an ISO-8601 date or
   date-time with a validation error otherwise, or (b) normalize on write. (a) is preferable —
   explicit rejection beats silent coercion — but it is a breaking change for anyone already
   storing loose values, so it may warrant its own issue. At minimum, document the expected
   format in `CONTEXT.md`.

### The breaking side effect — call it out in the changelog

`add.ts:78-84` and `update.ts:46-50` make `--occurred-at` an `INVALID_ARGS` error for any kind
that defines `occurredAtSource`. Today `mem add source --occurred-at ...` is accepted and
works; after this change **it starts failing**. That is the intended design (`SPEC §3.1`:
"no second knob"), but it will break existing callers — including a migrator for the corpus
that prompted this report, which currently passes `--occurred-at` explicitly precisely because
the mirror does not fire. Needs a CHANGELOG entry under a breaking-change heading, and the
error message already names the payload field to use instead, which is the right nudge.

### Key interfaces

- `src/kinds/source.ts` — add `occurredAtSource: "published_at"` to the `KindDef`.
- `src/commands/add.ts:78` and `src/commands/update.ts:46,73` — consumers; no change expected.
  This is the first kind to exercise them in the fork, so their tests may currently be
  covering a synthetic kind. Verify they are exercised against `source` after the change.
- `CONTEXT.md` **Source** entry — note that `published_at` drives `occurred_at` and state the
  accepted format.
- `CHANGELOG.md` — the `--occurred-at` rejection.

### Acceptance criteria

- [x] `mem add source --payload '{"source_type":"article","published_at":"2024-01-01"}'`
      returns `occurred_at: "2024-01-01"` (stored verbatim — no normalization, per (a)).
- [x] Omitting `published_at` leaves `occurred_at: null`.
- [x] `mem update <source> --payload-merge '{"published_at":"2025-06-01"}'` re-fires the mirror.
- [x] `mem update <source> --payload-merge '{"published_at":null}'` clears `occurred_at` back to
      `null` (the RFC 7386 delete path).
- [x] `mem add source --occurred-at ...` now fails `INVALID_ARGS` with a message naming
      `published_at`; same for `update`.
- [~] Two sources with `published_at` a year apart rank in the expected order for a query where
  the FTS term is equally strong in both, and list in the expected order in listing mode.
  **Listing mode and the filter path are pinned by test; the equal-FTS ranking case is
  not separately asserted** — it follows from `recencyDecay` reading
  `COALESCE(occurred_at, created_at)`, which was already correct and untouched here.
- [x] `--since` / `--until` filter sources by `published_at`.
- [x] The chosen `published_at` format decision is documented, and if (a) was chosen, a
      malformed value is rejected with a `UserError`. → (a) chosen; `VALIDATION_FAILED`
      naming `payload/published_at`.

### Out of scope

- Backfilling `occurred_at` on sources already stored without it (a caller can
  `--payload-merge` the same value to re-fire the mirror; mention this in the CHANGELOG).
- Adding `occurredAtSource` to other kinds — none of the remaining five has an obvious payload
  time field.
- The recency weight (`query.weights.recency`) and the 30-day half-life.

### Reproduction confirmed

Yes — `occurred_at: null` on v0.1.0 (`6c0e47c`), and the grep showing no kind sets
`occurredAtSource`.

---

## Resolution

Fixed on branch `fork/strip-tracker` (2026-07-27).

`src/kinds/source.ts` sets `occurredAtSource: "published_at"`. Both consumers (`add.ts:78`,
`update.ts:46,73`) were already correct and needed no change — `source` is now the first kind
in the fork to exercise them, and the new tests hit them through the real CLI rather than a
synthetic kind.

**Format decision — (a), reject rather than coerce.** `published_at` is validated against an
ISO-8601 shape: `YYYY-MM-DD`, optionally `T` plus time, optional milliseconds, optional `Z`
or `±HH:MM`. `2024`, `20240101`, and `05/01/2026` are now `VALIDATION_FAILED`. Calendar
validity (`2024-13-45`) is deliberately not checked — this is a shape check, and the comment
in the kind file says so. Documented in `CONTEXT.md` (**Source**) and the `docs/SPEC_FORK.md`
payload table.

**Breaking changes, both in the CHANGELOG under a breaking heading**, as the report asks:
`--occurred-at` on a source is now `INVALID_ARGS` (error message names `published_at`), and
loose `published_at` values are rejected. The CHANGELOG also carries the backfill note — a
caller can re-fire the mirror on existing rows with
`mem update <id> --payload-merge '{"published_at":"…"}'`.

One in-repo caller had to move: `seedStandardGraph` in `src/testing.ts` passed
`--occurred-at` for `<id:6>`; it now carries the same timestamp as `published_at`, so every
downstream ordering and `--since`/`--until` assertion is unchanged.

**Tests:** `src/occurred-at.test.ts` — mirror on add, absent → null, update re-fires,
RFC 7386 null clears, `--occurred-at` rejected on both paths, four malformed and four valid
formats, and listing order plus `--since`/`--until` driven by publication date.
