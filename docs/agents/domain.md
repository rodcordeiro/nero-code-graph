# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

> **Not the same file as** `.agents/references/domain.md` — that file describes the **pack product purpose** (code-graph for agents). This file tells skills where to read glossary/ADRs.

## Before exploring, read these

- **`CONTEXT.md`** at the repo root, or
- **`CONTEXT-MAP.md`** at the repo root if it exists — it points at one `CONTEXT.md` per context. Read each one relevant to the topic.
- **`docs/ADRs/`** — read ADRs that touch the area you're about to work in. In multi-context repos, also check `src/<context>/docs/ADRs/` for context-scoped decisions.
- **`docs/specs/`** — specs with status (`pendente` / `implementado`) for the area you're touching.
- **`.agents/references/`** — operational checkout notes (structure, runtime, contracts, security). Index: `.agents/references/index.md`.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Single-context repo (this repo):

```
/
├── CONTEXT.md
├── AGENTS.md
├── .agents/references/          ← pack/runtime notes for agents
├── docs/ADRs/                   ← ADRs (created when decisions land)
├── docs/specs/                  ← specs with status (pendente / implementado)
├── docs/agents/                 ← engineering-skills config (this folder)
└── docs/backlog/                ← seed tickets (canonical tracker = GitHub)
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal — either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders) — but worth reopening because…_
