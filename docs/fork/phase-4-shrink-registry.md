# Phase 4 — Delete kind files, shrink registry, drop project cascade

**Prereq:** Phase 3 committed green. **Outcome:** exactly 6 kinds registered. This is the
destructive step, now safe because after Phase 3 the 17 doomed kinds are referenced only by
their own files, the registry, and `kinds.test.ts`.

## Changes

### 1. Delete the 17 stripped kind files (`src/kinds/`)

```
activity  lab_result  meal  medication  mood  sleep  symptom  visit    # health (8)
transaction  subscription  measurement                                 # finance/tracker (3)
project  task  person  event  list  list_item                          # specific schemas (6)
```

Keep: `note.ts`, `idea.ts`, `insight.ts`, `source.ts`, `doc.ts`, `chunk.ts`.

### 2. `src/kinds/index.ts`

- Remove the 17 `import` lines and the 17 entries in the `KINDS` registry map (~lines 27–51);
  keep the 6.
- **Delete the `HEALTH_KINDS` export** (~lines 56–58) — `def.health` filters to empty and
  Phase 2 already removed its last consumer.
- **Keep `nonTerminalStatuses()`** (~lines 61–66) — generic, still used by `idea`.

### 3. `src/kinds/kind.ts`

- Drop the now-unused `health?: true` field from the `KindDef` type. (There is no `finance`
  flag — `health` is the only tracker flag.)

### 4. `src/kinds.test.ts`

- Shrink the hardcoded `ALL_KINDS` array (~lines 5–29) from 23 names to the 6 survivors.
- T3.1 (~lines 31–44) asserts the registry equals `ALL_KINDS` — it now checks 6.
- T3.2 (~lines 46–61) currently inspects `kinds task` (statuses) and `kinds note` (null
  statuses). `task` is gone — **repoint the status-bearing example to `idea`** and assert
  `idea`'s statuses; keep the `note` → null-statuses check.

### 5. `src/commands/update.ts` — ALREADY DONE in Phase 3

- The `project` archival-cascade block was removed in Phase 3 (it was entangled with the
  fixture rewrite: `T7.5` exercised it via the standard graph). Nothing to do here; just
  confirm `grep -n "archiv\|cascade" src/commands/update.ts` is clean.

### 5b. `src/add.test.ts` — retarget off deleted kinds

`add.test.ts` is not fixture-coupled but uses `task`/`transaction`/`event` directly as
example kinds, so deleting those kinds breaks it:

- **T5.2 full add** (`task` payload/status) → retarget to a surviving kind with a validated
  payload + status, e.g. `idea` (`category`, `--status committed`); or `source` for the
  payload-only assertions.
- **T5.3 payload validation** (`transaction` bad `amount`) → use a surviving kind whose schema
  rejects a bad value, e.g. `insight` `{"confidence":"high"}` (number) or `source` with a bad
  `source_type` enum.
- **T5.4 / T5.4b invalid + default status** (`task`) → `idea` (default `raw`; bad status
  rejected). Drop the `event` default-status case or move to `idea`.
- **T5.8 / T5.8b occurred_at mirror** test the `occurredAtSource` invariant via the `event`
  kind. **No surviving kind sets `occurredAtSource`** (only `event`/`medication` did), so the
  mirror becomes vestigial generic machinery. Decision: **delete T5.8/T5.8b** and leave the
  (harmless, dormant) mirror code in `add`/`update`, or note it for a later cleanup.

### 6. Leave alone (deliberate — spec §8)

- Generated columns `amount` / `due_at` and `idx_nodes_due_at` in
  `src/migrations/001_initial.sql`. They `json_extract` from payloads that no longer set them
  → harmless NULLs. Removing them requires a new migration; not worth it for v1.

## Verify

```bash
bun run typecheck
bun run test
# registry is exactly 6:
bun run dev kinds            # or: mem kinds  → note, idea, insight, source, doc, chunk
# deleted kinds rejected:
bun run dev add meal --title x   # must error unknown-kind (exit non-zero)
# no tracker residue in source:
grep -rn "HEALTH_KINDS\|\.health\b" src --include="*.ts"          # nothing
# portability round-trips:
bun run dev export ... && bun run dev import ...                  # see portability.test for exact CLI
```

## Commit

```
git commit -am "refactor(fork): delete 17 tracker kinds; shrink registry to 6; drop project cascade"
```
