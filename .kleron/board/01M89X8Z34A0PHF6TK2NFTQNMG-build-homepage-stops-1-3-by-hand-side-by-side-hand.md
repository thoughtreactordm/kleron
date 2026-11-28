---
taskId: 01M89X8Z34A0PHF6TK2NFTQNMG
title: 'Build homepage stops 1–3: By hand, Side by side, Hand it off'
status: todo
priority: high
labels:
  - kleron-site
  - sections
  - screenshots
workstream: WS39
workstreamId: WS39-8
dependsOn:
  - 01M89X7WPFAG46NS63RCQM46Q0
  - 01M89X8ETKV9AAJDDNPCYXPRTE
effort: medium
order: 118
created: '2026-11-25T17:50:22.306Z'
updated: '2026-11-25T17:50:22.306Z'
---
Repo: **kleron-site**.

## Outcome

Sections 2–4 of [[homepage-direction]], each with its title, body, feature list and real capture.

## Scope

- **By hand** (paper): "A real workspace first". Editor Mode capture; Editor Mode, Terminal and Git, Preview
- **Side by side** (page): "Pair with an agent, at your pace". Plan card + permission prompt crops; Plan first, Ask before each edit, Point at it, Diffs as they happen
- **Hand it off** (paper): "Hand over a card, keep the say". Kanban kickoff → Changes card; the plan lives in the repo, isolated worktrees, apply/keep/discard. Say that applying stages the changes and the commit is still yours
- Section ids match the hero dial links
- Replaces the current workflow-loop steps in `index.vue`

## Acceptance criteria

- Every claim checked against this repo at 0.28
- Images have alt text from `screenshots.json` and lazy-load below the fold
