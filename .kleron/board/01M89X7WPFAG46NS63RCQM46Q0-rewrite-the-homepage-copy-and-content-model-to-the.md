---
taskId: 01M89X7WPFAG46NS63RCQM46Q0
title: Rewrite the homepage copy and content model to the homepage direction
status: in-review
priority: high
labels:
  - kleron-site
  - copy
  - content-model
workstream: WS39
workstreamId: WS39-1
effort: medium
order: 0
created: '2026-11-25T17:49:47.082Z'
updated: '2026-11-25T18:02:43.810Z'
---
Repo: **kleron-site**.

## Outcome

`app/data/homepage.ts` and `app/types/content.ts` carry the eleven sections in [[homepage-direction]] (hero and dial, manifesto, four stops, Keep your craft, bento, Start simple, agents and local-first, CTA), with the doc's copy word for word or close to it.

## Scope

- Reshape the content types around the section table: hero + dial stops (label, caption, shot keys), manifesto, one block per stop (title, body, feature list, shot), Squad extras (outcome chips, "lines it won't cross", the off-by-default note), the four craft proofs and footnote, bento cells, and the retitled modes, local-first and CTA
- New titles: "Grows with you, not ahead of you." (modes), "Your machine, your accounts, your code." (local-first), "Kleron 1.0 is on its way" (CTA)
- No eyebrow fields at all; headings stand on their own (the uncommitted `index.vue` diff on `w2/release-refresh` already drops two eyebrows)
- Keep the old `loop`/`squad` data only until the section cards land, then delete it

## Acceptance criteria

- Sweep for the banned words in the doc's tone rules: agentic IDE, ADE, AI-powered, autonomous, 10x, ship faster, while you sleep, AI teammates, vibe coding
- Every capability claim names its control (worktree, ask, apply, limit or pause)
- A Familiar is "it"; no Familiar is named in the Squad foreground
- Nothing claims the P3 event triggers (CI failed, PR activity, release tags), or that agents never commit
- `npm run typecheck` and `npm run lint` pass
