## Agent Brief

**Category:** enhancement
**Severity:** medium — `suggest` becomes unusable on any corpus with structural tags
**Affects:** `@nook/mem` v0.1.0 (`6c0e47c`), `src/commands/suggest.ts`

**Summary:** `sharedTagCandidates` treats any shared tag as a similarity signal, with a score
that saturates at an overlap of 3 (`min(1.0, 0.4 * overlap)`). A tag applied to 124 nodes
therefore proposes links between all of them at score 1.0. Measured on a real 352-node corpus:
**124 of 205 suggestions came from a single tag**, and ~70% of all suggestions were structural
noise carrying information the graph's own edges already hold. The FTS half of `suggest` already
solves exactly this problem with a document-frequency ceiling; the tag half doesn't.

### Current behavior

Migrating a content repository (67 authors, 285 sources, 744 chunks, 1063 distinct tags,
tag namespaces `author/<slug>`, `format/<fmt>`, `topic/<subject>`) and then running
`mem suggest --limit 200`:

```
total suggestions: 205

shared-tags:author/anthropic       124     <- one author's items, pairwise
shared-tags:author/andrej-karpathy  28
shared-tags:format/tutorial         14
shared-tags:topic/deep-learning     13
shared-tags:format/lecture           5
shared-tags:topic/game-revenue       7
shared-tags:topic/copywriting        3
shared-tags:topic/agent-skills       3
```

152 of 205 (74%) come from `author/*` or `format/*`. Worse, they are _redundant_: these are
sibling pairs — two sources by the same author — and every one of them already reaches the
other in 2 hops through the `about` edge to their shared author `doc`. That relationship is
already retrievable via `mem query --tag author/anthropic` or `mem related <author-doc>`.
`suggest`'s job is to surface links the graph is _missing_; here it spends its budget
re-proposing a relationship the graph already encodes structurally, while pushing genuine
`topic/*` overlaps out of the result window entirely.

Note that the existing `hasEdge` guard (`suggest.ts:96`) does not catch these, and correctly
so: sibling sources have no _direct_ edge between them, only a shared neighbour.

`--limit 200` filled almost exclusively from one author. The review queue is the scarce
resource, and this floods it.

### Root cause

`src/commands/suggest.ts:9` joins tags with no frequency awareness:

```sql
FROM tags t1
JOIN tags t2 ON t2.tag = t1.tag AND t1.node_id < t2.node_id
GROUP BY t1.node_id, t2.node_id
```

and scores at `suggest.ts:24`:

```ts
score: Math.min(1.0, 0.4 * (r.overlap as number)),
```

A tag on _n_ nodes contributes n(n-1)/2 candidate pairs; for n=124 that is 7,626 pairs from one
tag. Meanwhile the FTS side of the same file already rejects exactly this shape
(`ftsSimilarityCandidates`, ~`suggest.ts:57`):

```ts
// a term in more than this many documents is corpus noise, not a
// similarity signal (T13.8) — and the source of the quadratic blowup
const dfCeiling = Math.max(20, Math.ceil(nodes.length / 10));
```

The reasoning in that comment applies verbatim to tags. The tag path just never got it.

### Desired behavior — decision needed

Two viable fixes. **Recommend (A)**; (B) is a reasonable complement.

**(A) Document-frequency ceiling on tags, mirroring `dfCeiling`.** A tag attached to more than
`max(20, ceil(liveNodes/10))` nodes is corpus structure, not similarity, and is skipped as a
candidate source. Wholly consistent with the existing FTS rule, needs no configuration, and
requires no knowledge of a caller's tag conventions. It generalizes: it also handles a `topic/*`
tag that grows into a hub.

**(B) Namespace exclusion.** Skip tags matching configured prefixes (e.g. `author/`,
`format/`). More surgical and more predictable, but it hardcodes a convention `mem` does not
own, and it needs a new config key (`suggest.exclude_tag_prefixes`).

An optional third measure, if the ceiling alone proves insufficient: **skip pairs already
connected within 2 hops**, not just directly. `hasEdge` (`suggest.ts:96`) covers the direct
case already; extending it to a shared-neighbour check would eliminate the sibling-pair class
at its root rather than by tag frequency. More expensive, and probably unnecessary once (A)
lands — mentioned so the option is on the record, not as a requirement.

Consider also softening the score so it does not saturate at overlap 3 — an inverse-frequency
weight (rarer shared tag ⇒ higher score) would rank two nodes sharing `topic/k0rdent` above two
sharing `topic/ai`. Optional; the ceiling delivers most of the benefit.

### Key interfaces

- `sharedTagCandidates` in `src/commands/suggest.ts:9` — the fix site.
- `dfCeiling` in `ftsSimilarityCandidates` — reuse the expression; hoist it so both paths share
  one definition and cannot drift.
- `src/config.ts` `CONFIG_DEFAULTS` — only if (B) or a configurable ceiling is chosen.
- `link_suggestions` table — unchanged. Existing pending rows from before the fix stay; note in
  the PR whether they should be cleared (`status = 'rejected'` mass-update) or left to be
  reviewed away.

### Acceptance criteria

- [ ] A tag applied to more nodes than the ceiling produces **no** candidates.
- [ ] A tag applied to a handful of nodes still produces candidates (no regression in the case
      `suggest` exists for).
- [ ] A corpus shaped like the one above yields a suggestion set with no single tag exceeding a
      small fraction of the total.
- [ ] Existing `suggest` tests pass; the FTS path is untouched (beyond hoisting the ceiling),
      and the `hasEdge` guard still filters directly-connected pairs.
- [ ] The ceiling is defined once and used by both candidate generators.
- [ ] If (B): the config key is documented, and an unset value keeps current behavior for the
      tag path except for the ceiling.

### Out of scope

- `suggest review` / `accept` / `reject` workflow and their statuses.
- The FTS similarity path, beyond hoisting the shared ceiling.
- Automatic edge creation without review.
- Rewriting the corpus's tag conventions — `author/*` tags are load-bearing for
  `mem query --tag author/<slug>` and are not going away on the caller's side.

### Reproduction confirmed

Yes — counts above are measured from a real 352-node migrated store on v0.1.0 (`6c0e47c`).
Reproducible synthetically: create 40 sources all tagged `author/x` plus 2 sharing
`topic/rare`, run `mem suggest --limit 50`, and observe the queue fill with `author/x` pairs.
