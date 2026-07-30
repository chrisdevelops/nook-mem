# Nook Memory

A single agent-agnostic memory graph: typed nodes connected by edges, captured and queried through the `mem` CLI by any agent.

## Language

**Kind**:
The structural type of a node — its payload schema, status vocabulary, and machinery enrollment. Kinds are grammar; a new kind is justified only by a distinct payload shape, lifecycle, or machinery, never by topic.
_Avoid_: type, category, schema (alone)

**Tag**:
Free vocabulary attached to a node. Topics, domains, and hierarchies (`topic/<slug>/…`) live here, not in kinds.

**Dedupe key**:
Caller-owned identity for a node — a URL, a file path, a stable slug — unique per kind. What the key _means_ is the caller's decision; `mem` only enforces uniqueness. Its presence turns `add` into an upsert, which is how a caller whose system of record lives outside `mem` re-runs an ingest without duplicating the graph. Distinct from the node id, which `mem` mints and never reuses.
_Avoid_: external id, slug (alone)

The kind set is deliberately small (6) — a shared filing vocabulary for agent memory, not a tracker. Structural meaning lives in edges and tags; kinds are filing guidance. (This repo is a fork that stripped the original health/finance tracker kinds — see `docs/SPEC_FORK.md`.)

**Note**:
The freeform capture primitive. Title + body + tags + edges carry everything; the payload is empty. When in doubt, it's a note.
_Avoid_: memo, entry (as the node)

**Idea**:
An anchor node for a thought pursued over time, with a `raw → exploring → committed → shelved` lifecycle (`shelved` is terminal). Fragments are `note`s linked `part_of` → the anchor; never edit the anchor's body — add linked notes instead.
_Avoid_: project, task (those tracker kinds were removed)

**Insight**:
A distilled claim, linked `derived_from` → its source(s), with an optional `confidence`. The promotion target: what repetition or explicit capture turns raw notes/sources into.
_Avoid_: fact, conclusion (as the node)

**Source**:
Provenance for external material — `source_type` is one of youtube/podcast/article/conversation, plus optional `url`/`author`/`published_at`. The trust-weighting premise (local sources over web search) rests on this structured origin. `published_at` is the node's `occurred_at`: it must be an ISO-8601 date (`2024-01-01`) or date-time (`2024-01-01T09:30:00Z`), the CLI mirrors it, and `--occurred-at` is refused so there is no second knob. Absent, recency falls back to import time. `local_path` records where the artifact lives on disk so a hit leads back to the file rather than dead-ending at a URL — opaque to the CLI, never resolved or checked, and relative to a caller-owned root by convention; `duration_seconds` and `has_transcript` carry the two per-source scalars that have no tag semantics.
_Avoid_: link, reference (as the node — `references` is an edge)

**Doc**:
Durable project knowledge: a spec, decision, runbook, or reference (`doc_type`), optionally scoped to a `project_slug`.
_Avoid_: note (a doc is durable and typed; a note is freeform)

**Chunk**:
A segment of a `source`, linked `part_of` → it, carrying its `position`. CLI-created when a source body is ingested, for FTS granularity; recall dedups chunks back to the parent document. CLI-owned for its whole life: the layer is rebuilt when the source body changes and follows the source through delete, restore, and purge. Chunk ids are therefore not stable across a body change — a derived index, not a citation anchor.
_Avoid_: fragment, passage (as the node)
