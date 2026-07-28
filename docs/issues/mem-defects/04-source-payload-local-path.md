## Agent Brief

**Category:** enhancement
**Severity:** medium — forces a 200 KB CLI round-trip where a file read would do
**Affects:** `@nook/mem` v0.1.0 (`6c0e47c`), `src/kinds/source.ts`

**Summary:** The `source` payload is `additionalProperties: false` over exactly
`url / source_type / author / published_at`. There is no field for **where the material lives
locally**, so an agent that finds a source in `mem` has no way back to the file on disk — its
only option is `mem get <id> --with-body`, pulling the entire transcript (215 KB for a single
long video) through the CLI and into context. Requesting a `local_path` today is a hard
validation failure.

### Current behavior

```sh
export XDG_DATA_HOME=$(mktemp -d)
mem add source --title x --payload '{"source_type":"article","local_path":"a/b/"}'
# -> {"error":{"code":"VALIDATION_FAILED","message":"payload must NOT have additional properties"}}
```

The schema is closed, and correctly so — the objection here is to its contents, not its
strictness. Nor do tags substitute: a filesystem path in a tag is unreadable in listings,
pollutes FTS (tags are BM25-weighted 5×), and would pair unrelated nodes in `suggest`.

### Why this matters for the stated premise

`CONTEXT.md` justifies the `source` kind by trust-weighting: "the trust-weighting premise
(local sources over web search) rests on this structured origin." A local source that cannot
be located locally only half-satisfies that. Concretely, for a corpus of 285 transcripts
(8.2 MB) organized as `data/<author>/<type>/<item>/transcript.txt`, the ideal retrieval flow
is: query `mem` → get the hit's `local_path` → read that file directly, cheaply, with normal
file tooling. Without the field, every hit's provenance dead-ends at a URL and the body must
be re-materialized through SQLite.

### Desired behavior

Extend the `source` payload with three optional fields:

| Field              | Type                | Why                                                                                                                                                                                                                                                                                                                                                  |
| ------------------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local_path`       | `string`, optional  | Path to the artifact on disk. **Relative** paths are the point — an absolute path breaks the moment the tree is synced to another machine, and the reporting corpus keeps every path relative to its own root for exactly that reason. Document the convention: relative to a caller-owned root, resolved by the caller, never interpreted by `mem`. |
| `duration_seconds` | `number`, optional  | Audio/video length. Currently unrepresentable, and it is the natural signal for "is this a 3-minute clip or a 3.5-hour lecture" when deciding what to fetch.                                                                                                                                                                                         |
| `has_transcript`   | `boolean`, optional | A source can legitimately exist as metadata + audio with no transcript yet (captionless podcast, pending STT). Recording that honestly beats an empty body that reads as a failed ingest.                                                                                                                                                            |

`mem` must treat `local_path` as opaque: no existence check, no resolution, no normalization.
Validation stays a string check. The kind set does not change and no new kind is introduced —
this is a payload widening within an existing kind, which the "kinds are grammar" rule in
`CONTEXT.md` does not restrict.

**Not proposed:** `format`, `topics`, `featured_with`, `chapters`. Those are genuinely
tag-and-edge material and belong where they already work (`format/<x>` tags, `topic/<x>` tags,
`references` edges). Only fields that are per-source scalars with no tag semantics are asked
for here.

### Key interfaces

- `src/kinds/source.ts:8` — the TypeBox payload object. Three `Type.Optional` additions.
- `mem kinds source` output — picks the new fields up automatically from the schema.
- `CONTEXT.md` **Source** entry and any SPEC table listing the source payload — update the
  field list so the docs stay the discovery surface for the payload contract.
- No migration: `payload` is a JSON text column and the fields are optional, so existing rows
  stay valid.

### Acceptance criteria

- [ ] `mem add source --payload '{"source_type":"youtube","local_path":"a/b/transcript.txt","duration_seconds":12683,"has_transcript":true}'` succeeds and round-trips through `mem get`.
- [ ] Wrong types are still rejected (`local_path: 12`, `duration_seconds: "abc"`, `has_transcript: "yes"`).
- [ ] A genuinely unknown key is still rejected — the schema stays closed.
- [ ] Omitting all three still succeeds; existing sources are unaffected.
- [ ] `mem kinds source` lists the new properties.
- [ ] `mem export` / `mem import` round-trips a source carrying all three fields.
- [ ] `CONTEXT.md` (and the SPEC payload table, if present) lists them.

### Out of scope

- Any path resolution, existence checking, or file reading by `mem`.
- A `local_path` on other kinds (`doc` has `project_slug` and is not artifact-backed).
- Relaxing `additionalProperties: false` anywhere.
- A general-purpose free-form metadata bag — that would defeat the point of typed payloads;
  if these three are the wrong three, argue the fields, not the strictness.

### Reproduction confirmed

Yes — validation failure reproduced on v0.1.0 (`6c0e47c`).

---

## Resolution

Fixed on branch `fork/strip-tracker`. Implemented exactly as specified — three
`Type.Optional` additions to the TypeBox payload in `src/kinds/source.ts`, nothing else.

**`local_path` is opaque.** Validation is a string check and no more: no existence check, no
resolution, no normalization. A test pins this with a path that is relative, traverses upward,
contains spaces, and does not exist (`"../not real/./a b/transcript.txt"`) — it round-trips
byte-for-byte. The convention (relative to a caller-owned root, resolved by the caller) is
documented in `CONTEXT.md` and the `docs/SPEC_FORK.md` payload table rather than enforced,
which is what keeps `mem` out of the business of knowing the caller's tree.

**`duration_seconds` is a plain `Type.Number()`** with no range constraint. A negative duration
is nonsense, but the report asked for three fields and explicitly not for extra strictness
("argue the fields, not the strictness"), so no bound was invented that the caller did not ask
for.

**No migration, and the schema stays closed.** `payload` is a JSON text column and all three
fields are optional, so existing rows stay valid — confirmed by a test that adds a source with
none of them. `additionalProperties: false` is untouched: a near-miss key (`transcript_path`)
is still `VALIDATION_FAILED`. That test is worth keeping precisely because it passed _before_
the change too — after it, it passes for the right reason rather than because the field set was
empty.

**Not implemented, as the report asks:** `format`, `topics`, `featured_with`, `chapters` (tag
and edge material), `local_path` on other kinds, and any relaxation of the closed schema.

**Tests:** `src/source-payload.test.ts` — round-trip through `get`, opaque path storage, wrong
types rejected for all three (`local_path: 12`, `duration_seconds: "abc"`, `has_transcript:
"yes"`), unknown key still rejected, all three omitted still valid, `mem kinds source` listing
the new properties, and an `export` → `import` round-trip into a fresh store. Suite green:
126 tests, typecheck clean.
