# nook-mem Fork Specification

**Source:** `chrisdevelops/nook-kb` (v0.5.1)
**Target:** `nook-mem` — the persistent memory layer for the agent
**Status:** Draft v1
**Relationship to MEMORY-SPEC.md:** This is the concrete fork plan that realizes the Tier 3 (persistent) layer described in MEMORY-SPEC.md §5.

---

## 1. Why fork at all

`nook-kb` already implements the persistent memory architecture we designed: a thin fixed skeleton (`nodes` + `edges` + `tags` + FTS5), a closed typed-edge vocabulary, weighted recency-decayed recall, multi-hop graph expansion with a `via` trail, a propose-don't-infer link suggestion engine, and `[[wikilink]]` resolution. That engine is sound and stays.

What drifted is the **kind library**. The repo accumulated 23 kinds serving a personal health-and-finance tracker (`meal`, `medication`, `lab_result`, `mood`, `sleep`, `transaction`, etc.) plus a reports subsystem (`medical-history`, `finance`, `health-correlations`). None of that serves agent memory. It is cognitive and maintenance weight.

**The fork keeps the engine, strips the tracker.** We reduce to a small, deliberate kind vocabulary whose only job is to help the agent file knowledge consistently.

---

## 2. Design decision: keep a small kind set (not zero, not many)

We considered three models:

- **One untyped node, kinds as tags.** Maximally minimal, but loses self-documentation.
- **Primitive + payload only where structure is real** (essentially just `source`). Minimal, but the agent loses a filing vocabulary.
- **Small fixed set (chosen).** 6 kinds the agent reads via `mem kinds` to know how to file things, even where the payload is thin.

**We chose the small set.** Reasoning:

- The value of a kind here is **not** primarily its payload. It is a **shared vocabulary** that makes the agent file consistently across thousands of sessions. Without it, the same fact lands as a `note` one day and something else the next, and recall degrades.
- The structural meaning still lives in **edges and tags**, not kinds (proven by `part_of` being edge-based and kind-agnostic). Kinds are filing guidance, not the organizing principle.
- A thin or empty payload is an acceptable cost. The `kind` column is one TEXT field; an empty `Type.Object({})` payload (as `note` already has) costs nothing at runtime.

Accepted tradeoff: a couple of kinds (`idea`, `chunk`) carry payloads that barely earn their keep. We keep them for vocabulary consistency, not for their fields.

---

## 3. The final kind set (6)

All six already exist in `nook-kb` with clean, agent-relevant payloads. No new kind code is written; we keep these and delete the rest.

| Kind      | Payload                                                                                                                                                                                                                                                             | Status lifecycle                      | Role in agent memory                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `note`    | none (`{}`)                                                                                                                                                                                                                                                         | none                                  | The freeform capture primitive. Title + body + tags + edges carry everything.                                  |
| `idea`    | `category?` (business/product/goal/other)                                                                                                                                                                                                                           | raw → exploring → committed → shelved | Anchor node. Fragments link `part_of`. The "chase a thought down its trail" pattern.                           |
| `insight` | `confidence?` (number)                                                                                                                                                                                                                                              | none                                  | The **promotion target**. Distilled claim, links `derived_from` → source(s). The batch routine creates these.  |
| `source`  | `source_type` (youtube/podcast/article/conversation), `url?`, `author?`, `published_at?` (ISO-8601 date or date-time; mirrored into `occurred_at`, so `--occurred-at` is `INVALID_ARGS`), `local_path?` (opaque to the CLI), `duration_seconds?`, `has_transcript?` | none                                  | Provenance. The trust-weighting premise (local sources outrank web search) depends on this structured payload. |
| `doc`     | `project_slug?`, `doc_type?` (spec/decision/runbook/reference)                                                                                                                                                                                                      | none                                  | Durable project knowledge (specs, decisions, runbooks).                                                        |
| `chunk`   | `position` (number)                                                                                                                                                                                                                                                 | none                                  | Segment of a `source`, links `part_of`. CLI-created during source ingest for FTS granularity.                  |

**Why these six and not fewer:**

- `note`, `insight`, `source` are non-negotiable: capture primitive, promotion target, provenance.
- `idea` survives because the anchor-plus-fragments pattern is core to the second-brain goal, and `category` aids filtering.
- `doc` + `chunk` survive **only if** the layer ingests and chunks full documents. See §4.

---

## 4. Open decision carried in: ingest model

`doc` and `chunk` only earn their place if the layer stores full document text chunked for FTS. Two models:

- **Full-document ingest** → keep `doc` + `chunk` (6 kinds). The chunker splits a source body into `chunk` nodes linked `part_of` → source; recall dedups chunks back to the parent.
- **Distilled-insight + source-pointer** → drop `doc` + `chunk` (4 kinds: `note`, `idea`, `insight`, `source`). Sources are referenced, not stored whole; the agent stores distilled `insight` nodes linked `derived_from` → a lightweight `source`.

**Recommendation on record:** keep all 6 for v1. Chunking already works and costs nothing if unused, and full-text ingest is plausibly wanted for the YouTube/article knowledge-base use case. Revisit if `chunk` proves dead weight after real use.

---

## 5. What gets deleted

### 5.1 Kind files (17 removed)

Delete from `src/kinds/`:

```
activity  lab_result  meal  medication  mood  sleep  symptom  visit   # health (8)
transaction  subscription  measurement                                # finance/tracker (3)
project  task  person  event  list  list_item                         # specific schemas (6)
```

### 5.2 Reports subsystem (entire)

Per decision, **reports are killed entirely** (not just health ones). Delete:

```
src/reports/                       # whole directory
  finance.ts
  health-correlations.ts
  medical-history.ts
  tasks.ts
  index.ts
  shared.ts
src/commands/report.ts             # if present (report dispatch)
```

### 5.3 Test files (remove tracker/report tests)

```
src/medication.test.ts
src/measurement.test.ts
src/wellness-kinds.test.ts
src/report-health.test.ts
src/report-finance.test.ts
src/report-tasks.test.ts
src/report.test.ts
```

---

## 6. What gets edited (surgical)

### 6.1 `src/kinds/index.ts`

- Remove 17 imports and 17 registry entries; keep the 6.
- **Delete the `HEALTH_KINDS` export entirely.** With no health kinds, `def.health` filters to empty. Nothing should reference it after §6.2.
- Keep `nonTerminalStatuses()` (generic, still used by `idea`).
- Remove the `health` field usage; optionally drop `health`/`finance` flags from `KindDef` type in `kind.ts` since no kind sets them anymore.

### 6.2 `src/commands/suggest.ts`

- **Remove `temporalCandidates()`** entirely. It is hardcoded to `HEALTH_KINDS` (same-day/next-day correlation) and is health-shaped. Remove its `HEALTH_KINDS` import.
- **Keep `sharedTagCandidates()` and `ftsSimilarityCandidates()`.** These are the general-purpose signals (tag overlap, FTS more-like-this). Both are guarded by the shared `dfCeiling` — a tag or title term on more than `max(20, ceil(live non-chunk nodes / 10))` documents is corpus structure, not similarity (defect 06) — and tag overlap scores by inverse frequency so a rare shared tag outranks a common one. They are the suggestion engine for agent memory.
- Update the suggestion aggregator to call only the two surviving signals.

> Preserve `temporalCandidates` in a branch or a `docs/` note. If a "what was I working on around the same time" signal is ever wanted, it is the template.

### 6.3 `src/reports/index.ts` and dispatch

- Delete `src/reports/` (per §5.2).
- In `src/run-command.ts`: remove the `report <name>` command registration, the `reportCommand` import, and the `--month` finance option. Remove report-related help text.

### 6.4 `src/run-command.ts` (suggest dispatch)

- Keep the full `suggest [action]` command (compute/review/accept/reject) — propose-don't-infer is core. Only its internal temporal signal was removed in §6.2.

### 6.5 `src/testing.ts`

- Replace the two health-flavored fixture tag strings (`health/food`, `health/symptom`) with neutral agent-memory fixtures (e.g. `topic/agents`, `topic/sqlite`). Cosmetic, fixture-only.

### 6.6 Docs

- Rewrite `README.md`: drop meal/lab_result/finance examples; show `note`/`idea`/`insight`/`source` usage. Update the `mem report` line out; update the relations and kinds listings.
- Update `CLAUDE.md` / `CONTEXT.md` if they describe tracker behavior.

---

## 7. What stays untouched (the engine)

Zero changes. These have no tracker coupling and are the load-bearing memory layer:

```
src/sqlite.ts          schema + pragmas (WAL, FK)
src/migrations/001_initial.sql   nodes/edges/tags/link_suggestions/fts
src/commands/query.ts  FTS seeding + BFS expansion + ranking + chunk dedup
src/commands/related.ts neighborhood traversal
src/edges.ts           edge creation, canonicalization
src/relations.ts       8-rel closed vocabulary
src/wikilinks.ts       [[link]] → references edges
src/chunker.ts         source → chunk splitting
src/fts.ts             FTS sync
src/store.ts           node CRUD
src/commands/add.ts, get.ts, update.ts, lifecycle.ts, link.ts, tag.ts, kinds.ts, stats.ts, portability.ts
```

The 8-relation vocabulary stays intact: `references`, `relates_to`, `derived_from`, `about`, `part_of`, `blocks`, `follows`, `evidences`. (`blocks`/`follows` were task-flavored but are generic enough to keep; cutting them is optional and low-value.)

---

## 8. Final shape of nook-mem

```
nodes        id, kind, title, body, payload(JSON), status, occurred_at, timestamps, deleted_at
             + generated cols: amount, due_at  (harmless; from payload json_extract)
edges        src, dst, rel, weight, origin, created_at   (8 rels)
tags         node_id, tag
link_suggestions  src, dst, score, reason, status
nodes_fts    FTS5 over title/body/tags

kinds:       note, idea, insight, source, doc, chunk      (6)
relations:   references, relates_to, derived_from, about, part_of, blocks, follows, evidences  (8)
suggestion:  shared-tags + fts-similarity  (temporal removed)
reports:     none
```

> Note: the `amount` and `due_at` generated columns were added for finance/task kinds. They are harmless (they `json_extract` from payloads that no longer set them, yielding NULL) and removing them requires a migration. **Leave them for v1**; drop in a later migration if desired. This is a deliberate "don't migrate without reason" call.

---

## 9. How the agent consumes nook-mem

### 9.1 Integration shape

`mem` is a CLI. The agent accesses it through a **skill** (per MEMORY-SPEC §2/§5). JSON to stdout, errors to stderr, exit 0/1/2. No MCP server, no library binding — a subprocess call. This matches the "persistent layer is a CLI the agent accesses via a skill" decision.

### 9.2 Self-discovery

The agent runs `mem kinds` to learn the vocabulary and payload contracts at runtime, rather than hardcoding them. This is the payoff of keeping a kind set: the agent reads how to file, then files consistently. `mem kinds <kind>` returns the payload contract, statuses, and defaults for one kind.

### 9.3 The capture discipline (enforced in the skill prompt)

The skill instructs the agent, on every write:

1. **Search before adding** — `mem query "<terms>"` to find existing related nodes.
2. **Decide skip / update / insert** (MEMORY-SPEC §6 dedupe): near-identical → skip; same subject new info → `mem update`; genuinely new → `mem add`.
3. **Always link what you add** — `--link <id>:<rel>` so no node is an orphan. An unlinked node cannot surface through graph expansion.

### 9.4 The two write paths (real-time)

Per MEMORY-SPEC §6, only explicit writes happen in real time, both via the skill:

- **User says "store this"** → `mem add` (or `mem update`), routed through the search-first discipline.
- **Agent certain** → same.

The batch promotion path (repetition-based) is a separate routine that reads JSONL logs and calls `mem add`/`mem update`; it is specced in MEMORY-SPEC §7, not here.

### 9.5 The pre-hook (recall)

Per MEMORY-SPEC §8, before each turn the agent (or harness) runs `mem query` with terms derived from the user message, plus an always-injected core set, and injects results into the system prompt. The `via` trail on expanded hits lets the agent explain _why_ a memory surfaced.

### 9.6 Typical agent call sequences

```
# Recall before answering
mem query "telegram adapter retry" --hops 1 --limit 8

# Store a distilled insight from a source, linked to provenance
mem add source --title "Karpathy: agent design talk" \
        --payload '{"source_type":"youtube","url":"..."}'
mem add insight --title "Guardrails beat instructions for agent safety" \
        --payload '{"confidence":0.8}' --link <source-id>:derived_from

# Capture a fragment under an idea anchor (search the anchor first)
mem query "nook memory anchor" --kind idea
mem add note --title "mem dedupe is three-way not two" --link <idea-id>:part_of

# Periodically surface proposed links for ratification
mem suggest --limit 20
mem suggest review
mem suggest accept <src> <dst>
```

---

## 10. Verification plan

Before trusting the fork, prove the strip broke nothing load-bearing:

1. **Test suite green after strip.** Run `bun test`. The engine tests (`query`, `edges`, `graph`, `wikilinks`, `chunker`, `add`, `lifecycle`, `portability`, `kinds`, `smoke`) must pass. Removed tests are the tracker/report ones only.
2. **`mem kinds` returns exactly 6.** Assert the registry is the intended set.
3. **`mem add` rejects deleted kinds.** `mem add meal ...` must error with unknown-kind, proving the registry shrank.
4. **Suggestion engine still produces candidates** from tag overlap and FTS similarity on a seeded corpus, with no reference to `HEALTH_KINDS`.
5. **`grep -rn "HEALTH_KINDS\|health\|medical\|finance" src --include="*.ts"`** returns only intended residue (ideally nothing outside comments).
6. **Round-trip portability** (`mem` export/import) still works — confirms schema integrity after edits.

Prefer these checks over confidence. Where a behavior can't be asserted yet (e.g. "is the 6-kind vocabulary the right filing guidance?"), say so and tune against real agent usage.

---

## 11. Effort summary

This is a **delete-and-unwire job, not a refactor.** Coupling is shallow: `HEALTH_KINDS` has 3 call sites (registry definition, one suggest function, one report), all removed cleanly. The query engine, edge model, wikilinks, FTS, and two of three suggestion signals come through untouched. Risk is low; the verification plan in §10 makes it provable rather than assumed.
