# Nook Memory (`@nook/mem`)

Agent-agnostic memory layer: one SQLite database accessed through a `mem` CLI, shared by all agents.

This project uses Bun. Tests run with Vitest: `bun run test`. Typecheck: `bun run typecheck`.

This repo is a fork of `nook-kb` that strips the health/finance tracker down to a 6-kind
agent-memory layer (`note`, `idea`, `insight`, `source`, `doc`, `chunk`). The authoritative
spec is `docs/SPEC_FORK.md`, executed in phases under `docs/fork/`. The original tracker
`SPEC.md`/`TDD.md` are archived in `docs/archive/` for historical reference only — do not use
them to guide work.

For the development workflow, see docs/agents/workflow.md.

## Agent skills

### Issue tracker

Issues and PRDs live in GitHub Issues (`chrisdevelops/nook-mem`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical defaults: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` at the repo root + `docs/adr/`. See `docs/agents/domain.md`.
