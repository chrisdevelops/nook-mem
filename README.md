# mem — shared agent memory

One SQLite-backed memory layer shared by every agent on this machine. JSON to stdout; errors to stderr; exit 0 ok / 1 user error / 2 system error.

**Capture discipline: search before you add; always link what you add.**

## Install

Requires [Bun](https://bun.sh) (>= 1.2) on the target machine:

```sh
bun install --global github:chrisdevelops/nook-mem
```

This links a `mem` command into `~/.bun/bin` (`%USERPROFILE%\.bun\bin` on
Windows) — make sure that's on your PATH. Works on macOS, Linux, and Windows.
See [docs/install.md](docs/install.md) for pinned installs, local-dev linking,
data locations, and troubleshooting.

```
mem query [text] [--kind k]... [--tag t]... [--status s] [--since iso] [--until iso]
          [--hops 1..3] [--limit n] [--include-closed] [--raw] [--human]
          # no text = recency listing; hits expand 1 hop over edges by default —
          # hops/via on each hit explain why it surfaced
          # text is literal — pass a question or a slug verbatim; --raw opts in
          # to FTS5 operator syntax (AND/OR/NOT/NEAR, prefix*, "phrases")
mem related <id> [--hops 1..3] [--limit n]   # ranked neighborhood, no search text
mem add <kind> --title t [--body md | --body-stdin] [--payload json]
          [--tag t]... [--link <id>:<rel>]... [--status s] [--occurred-at iso]
          [--dedupe-key k]   # caller-owned identity, unique per kind: re-adding
                             # the same key upserts that node instead of
                             # appending a second one, so an ingest is re-runnable
mem get <id> [--with-edges] [--with-body]
mem update <id> [--title t] [--body md] [--payload-merge json] [--status s]
mem link <src> <dst> <rel>   |   mem unlink <src> <dst> <rel>
mem tag <id> <t>...          |   mem untag <id> <t>...
mem delete <id>              |   mem restore <id>
mem suggest [--limit n]      # compute link suggestions (run ad hoc or on a heartbeat)
mem suggest review [--limit n] | mem suggest accept <src> <dst> | mem suggest reject <src> <dst>
mem kinds [kind]   # payload contracts, statuses, defaults — self-discover here
```

Kinds (6): `note` (freeform capture), `idea` (anchor; status `raw→exploring→committed→shelved`), `insight` (distilled claim, `derived_from` a source), `source` (provenance: youtube/podcast/article/conversation), `doc` (spec/decision/runbook/reference), `chunk` (a segment of a source, `part_of` it). Run `mem kinds <kind>` for the payload contract.

Relations: `references` `relates_to` `derived_from` `about` `part_of` `blocks` `follows` `evidences`.

Wikilinks: `[[<id>]]` or `[[Exact Title]]` in a body becomes a `references` edge on add and body update (exact title match against live nodes — never guesses). Misses are returned as `unresolved_links` and are **not** retried when the target appears later: repair them now, while you know what they meant.

Ideas: create one `idea` anchor node; later fragments are `note`s linked `part_of` → the anchor (search for it first — never edit the anchor's body). Group constellations with hierarchical tags (`story/<slug>/...`).

Repeatable ingest: when the system of record lives outside `mem` (a content repo, a scraper, a notes tree), pass `--dedupe-key` — a URL, a file path, a stable slug. Re-running the load updates in place and returns `upserted: true` with the original id. On that path the input is the **whole node**: title, body, payload, status and tags are replaced, so a tag you stop sending is removed. Links stay additive (an edge another agent added is not yours to remove), and a key held by a soft-deleted node errors rather than resurrecting it — `mem restore <id>` first. `mem get` returns `dedupe_key`, so identity is verifiable without a caller-side ledger.

Examples:

```
mem query "telegram retry"                                  # search first…
mem add note --title "Backoff is jittered" --link <idea-id>:part_of   # …then capture, linked

# store a distilled insight against its provenance
mem add source --title "Karpathy: agentic systems talk" \
        --payload '{"source_type":"youtube"}'
mem add insight --title "Guardrails beat instructions for agent safety" \
        --payload '{"confidence":0.8}' --link <source-id>:derived_from

mem query "agent memory" --hops 2                           # widen across the graph
mem query --kind idea --status exploring                    # listing
```
