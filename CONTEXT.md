# Nook Memory

A single agent-agnostic memory graph: typed nodes connected by edges, captured and queried through the `mem` CLI by any agent.

## Language

**Kind**:
The structural type of a node — its payload schema, status vocabulary, and machinery enrollment. Kinds are grammar; a new kind is justified only by a distinct payload shape, lifecycle, or machinery, never by topic.
_Avoid_: type, category, schema (alone)

**Tag**:
Free vocabulary attached to a node. Topics, domains, and hierarchies (`topic/<slug>/…`) live here, not in kinds.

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
Provenance for external material — `source_type` is one of youtube/podcast/article/conversation, plus optional `url`/`author`/`published_at`. The trust-weighting premise (local sources over web search) rests on this structured origin.
_Avoid_: link, reference (as the node — `references` is an edge)

**Doc**:
Durable project knowledge: a spec, decision, runbook, or reference (`doc_type`), optionally scoped to a `project_slug`.
_Avoid_: note (a doc is durable and typed; a note is freeform)

**Chunk**:
A segment of a `source`, linked `part_of` → it, carrying its `position`. CLI-created when a source body is ingested, for FTS granularity; recall dedups chunks back to the parent document.
_Avoid_: fragment, passage (as the node)
