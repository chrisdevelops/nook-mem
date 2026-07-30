# `@nook/mem` defect reports

Seven issue-ready reports plus one comment, produced while evaluating a migration of the
`genius-distill` content repository (67 authors / 285 items / 8.2 MB of transcript) into
`mem`. Every defect was reproduced against a **throwaway store** via `XDG_DATA_HOME`;
the live `~/.local/share/nook/memory.db` was never written to.

Target repo: `chrisdevelops/nook-mem` — `@nook/mem` v0.1.0 at commit `6c0e47c`.
Bodies follow the Agent Brief template already used by issue #3.

## Status (branch `fork/strip-tracker`, 2026-07-30)

**All eight are fixed** — every bug and every enhancement, each with tests, a CHANGELOG entry,
and a `Resolution` section at the foot of its report. Verified against the reports' own repro
snippets on a throwaway `XDG_DATA_HOME`. Suite green: 140 tests, typecheck clean. Issue #3 is
closed on the tracker with `08` posted as a comment.

07 landed last, as planned, on top of 02 and 03: `mem add --dedupe-key` (option A), tags
reconciled, links additive, a key held by a soft-deleted node refused rather than resurrected,
and `import` counting `dedupe_conflicts`. One gap is left open on purpose and recorded in its
`Resolution`: a node that already exists cannot be given a key (`update` has no `--dedupe-key`),
so a caller adopting keys after the fact duplicates once and repairs via issue #2.

Three breaking changes, all in the CHANGELOG: `--occurred-at` on a `source` is now
`INVALID_ARGS` and a non-ISO `published_at` is rejected (both with 05), and `mem query` text is
literal rather than an FTS5 expression, so `OR`/`AND`/`NOT`/`NEAR`/`*`/`"phrases"` change
meaning silently unless `--raw` is passed (with 08 / #3). 07 is additive: it adds `dedupe_key`
to every node response and `dedupe_conflicts` to the `import` response, and changes nothing for
an `add` without the flag.

## Summary

| #   | File                                 | Category    | Severity | Status    | One line                                                                                                                   |
| --- | ------------------------------------ | ----------- | -------- | --------- | -------------------------------------------------------------------------------------------------------------------------- |
| 01  | `01-chunker-zero-chunks.md`          | bug         | **high** | **fixed** | A source with no sentence punctuation gets **0 chunks**; oversized paragraphs exceed the token budget without a hard cap   |
| 02  | `02-delete-purge-orphan-chunks.md`   | bug         | **high** | **fixed** | `delete` doesn't cascade to chunks; deleted and even purged documents stay fully searchable forever                        |
| 03  | `03-update-stale-chunks.md`          | bug         | **high** | **fixed** | `update --body` on a source doesn't re-chunk; recall returns text the source no longer contains                            |
| 04  | `04-source-payload-local-path.md`    | enhancement | medium   | **fixed** | `source` payload is closed and has no way to record where the material lives locally                                       |
| 05  | `05-source-occurred-at.md`           | bug         | medium   | **fixed** | `source` never wires `occurredAtSource`, so `published_at` is not mirrored into `occurred_at` and recency scoring is wrong |
| 06  | `06-suggest-structural-tag-noise.md` | enhancement | medium   | **fixed** | `suggest` is dominated by high-frequency structural tags — 70% noise measured on a real corpus                             |
| 07  | `07-idempotent-upsert.md`            | enhancement | medium   | **fixed** | No dedupe key or upsert, so any repeatable bulk sync duplicates the whole graph                                            |
| —   | `08-comment-on-issue-3.md`           | comment     | —        | **fixed** | Additional failing inputs for **existing issue #3**; do not file as new                                                    |

## Recommended order

01 → 03 → 02 are one family (chunk lifecycle) and are the ones that make a large
transcript corpus unusable. 05 is a one-line change with a CLI-breaking side effect worth
reading before 04. 07 depends on 02 and 03 being fixed first — without them, upsert is
built on a chunk layer that can't be corrected.

## Filing

**Everything here is fixed on the branch** — file 01–07 only if you want the history on the
tracker, and close them against the branch if you do. Issue #3 is already filed and now closed,
with `08` posted as a comment carrying the resolution and the full test matrix.

```sh
cd <nook-mem clone>
gh issue create --label bug         --title "chunker: a source with no sentence punctuation produces zero chunks" -F 01-chunker-zero-chunks.md
gh issue create --label bug         --title "delete/purge leave a source's chunks live and searchable forever" -F 02-delete-purge-orphan-chunks.md
gh issue create --label bug         --title "update --body on a source does not re-chunk; stale chunks stay in recall" -F 03-update-stale-chunks.md
gh issue create --label enhancement --title "source payload: add local_path (and duration_seconds/has_transcript)" -F 04-source-payload-local-path.md
gh issue create --label bug         --title "source does not mirror published_at into occurred_at (occurredAtSource unused by every kind)" -F 05-source-occurred-at.md
gh issue create --label enhancement --title "suggest: exclude or down-weight high-frequency structural tags" -F 06-suggest-structural-tag-noise.md
gh issue create --label enhancement --title "add an idempotent upsert path (dedupe key) for repeatable bulk sync" -F 07-idempotent-upsert.md
gh issue comment 3 -F 08-comment-on-issue-3.md
```

Add `--label ready-for-agent` to any of these once you've triaged it; 01–05 are specified
tightly enough for an AFK agent as written. The design choices 06 and 07 each carried are
settled and recorded in their `Resolution` sections — 07's "Decision needed" section is
answered there, not still open.

## Shared repro harness

Every repro in these reports starts with this, so nothing touches a real store:

```sh
export XDG_DATA_HOME=$(mktemp -d)
```
