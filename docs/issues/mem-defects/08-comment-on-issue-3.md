Additional confirmed failing inputs for this issue, from evaluating a bulk load of a 285-item
transcript corpus (67 authors, 8.2 MB) on v0.1.0 (`6c0e47c`). All against a throwaway
`XDG_DATA_HOME`. Posting so the test matrix covers the full character set rather than just `-`
and `:`.

**Beyond hyphens — three more classes, all reachable from ordinary use:**

```
mem query "agent's"                                    -> fts5: syntax error near "'"
mem query "software 3.0"                               -> fts5: syntax error near "."
mem query "what does karpathy say about tokenization?" -> fts5: syntax error near "?"
mem query "RAG:"                                       -> no such column: RAG
```

The apostrophe and question-mark cases matter most, because they are what an agent produces
when it passes a user's question through verbatim — which is the primary intended call pattern.
The decimal case (`software 3.0`, `GPT-4.1`, `v0.1.0`) shows up in any technical corpus. The
trailing-colon case is the same root cause as the hyphen but worth a test since it hits the
column-filter path rather than the operator path.

**Why the default matters more than it might look:** in this corpus the entire tag vocabulary is
hyphenated slugs — `claude-code` (41 items), `agent-skills`, `vibe-coding`, `prompt-injection`,
`ai-infrastructure`. Tags are weighted 5× in the BM25 seeding, so the highest-signal terms in the
store are precisely the ones that currently throw. `mem query "claude-code"` erroring means the
best available query for the most common subject in the corpus is unusable.

**One additional case worth deciding explicitly:** `mem query "vibe coding OR agents"` currently
_succeeds_ and is interpreted as an FTS5 `OR`. Under literal-by-default it will start matching
the literal token `OR` instead, which is the correct and intended consequence — but it is a
silent behavior change rather than an error becoming a result, so it deserves a line in the
CHANGELOG and a test pinning the new meaning.

**Suggested additions to the test matrix in the acceptance criteria:**

- [ ] `mem query "agent's"` — apostrophe, returns results or `[]`, never `SYSTEM`
- [ ] `mem query "software 3.0"` — embedded period / decimal
- [ ] `mem query "how do I do X?"` — trailing question mark
- [ ] `mem query "RAG:"` — trailing colon
- [ ] `mem query "vibe coding OR agents"` — bare `OR` treated literally by default, and as an
      operator under the raw flag

**Adjacent site, already safe — no action needed:** `ftsSimilarityCandidates` in
`src/commands/suggest.ts:66` also binds into `MATCH`, but it wraps the term in double quotes and
derives terms from `/[a-z0-9]{3,}/g`, so no operator character or embedded quote can reach it.
Flagging it only so it does not get "fixed" redundantly during this work — though whatever
quoting helper this issue produces would be the natural thing for it to share.

---

## Resolution

Fixed on branch `fork/strip-tracker`, together with issue #3 itself — this comment's whole
matrix is covered rather than just the hyphen and colon cases it was filed to add.

**Approach — literal by default, operators behind `--raw`** (the second option in #3's
"Suggested fix", with the flag). `literalMatchExpression` in `src/fts.ts` splits the text on
whitespace and quotes each token as an FTS5 phrase, doubling any embedded `"`. Quoting is
what makes a slug match as well as stop erroring: `"claude-code"` is the phrase `claude code`,
which is exactly how the unicode61 tokenizer stored it, so the tag hits on the term the user
actually typed.

Token filtering is Unicode-aware (`/[\p{L}\p{N}]/u`, matching what the tokenizer keeps) rather
than `[a-z0-9]`, so a non-ASCII query is not silently dropped. Text with no searchable token
at all (`"???"`) short-circuits to `[]` before reaching SQLite — an empty match expression is
itself a parse error, so returning no results is the honest answer.

**`SYSTEM` → `INVALID_ARGS`:** the seed query moved into `ftsSeeds`, which catches parse
failures (`isMatchSyntaxError`) and rethrows as `UserError("INVALID_ARGS", …)`. Genuine
failures — I/O, corruption — are rethrown untouched and still surface as `SYSTEM`. The guard
covers the literal path too, so a bug in the quoting can never reach the user as a `SYSTEM`
error. The raw SQLite message is kept in the `INVALID_ARGS` text, since under `--raw` the
caller asked for operator syntax and needs to know what it rejected.

**Bare `OR`:** confirmed as this comment predicted — literal by default (`[]` against a corpus
with no `OR` token), operator under `--raw`. It has a CHANGELOG line under a breaking heading
and a test pinning both meanings, since it is a silent change of results rather than an error
becoming a result. `AND`/`NOT`/`NEAR`, trailing `*`, and explicit `"phrases"` change the same
way and are named there.

**`ftsSimilarityCandidates` left alone**, as this comment asks. It was not "fixed"
redundantly; it does not share the new helper either, because its terms come from
`/[a-z0-9]{3,}/g` and cannot carry an operator character — routing them through the helper
would add a dependency without changing a single query.

**Tests:** `src/query.test.ts`, `issue #3` block — T3.1 hyphens (`e2e-test2`, `claude-code`,
`a-b-c`), T3.2 apostrophe / decimal / trailing `?` / trailing `:`, T3.3 bare `OR` both ways,
T3.4 `--raw` with unparseable syntax is `INVALID_ARGS` with exit 1 and empty stdout, T3.5
punctuation-only text is `[]` with exit 0. Suite green: 119 tests, typecheck clean. Verified
separately against this comment's own snippets on a throwaway `XDG_DATA_HOME`.
