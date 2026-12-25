# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

**Layout: single-context.** One `CONTEXT.md` at the repo root plus `docs/adr/`. There is no `CONTEXT-MAP.md` and no per-package context, even though this is a pnpm monorepo — every package serves the one Editor Core domain.

## Before exploring, read these

- **`CONTEXT.md`** at the repo root.
- **`docs/adr/`** — read ADRs that touch the area you're about to work in. If an ADR's 상태 is 「대체됨(ADR-00xx)」, it is history: follow the ADR it names. A 「일부 대체됨」 or 「수용됨」 line may name a later ADR that changed part of it.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

The repo also has background docs that are useful context but are **not** the domain model:

- `docs/REQUIREMENTS.md` — product requirements, policies and numbers, phase summary, open questions
- `docs/ARCHITECTURE.md` — architecture design, data model, flows, test strategy, known debts

## File structure

```
/
├── CONTEXT.md
├── docs/
│   ├── adr/
│   │   ├── 0001-....md
│   │   └── 0002-....md
│   ├── ARCHITECTURE.md
│   └── REQUIREMENTS.md
├── packages/
└── apps/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal — either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders) — but worth reopening because…_
