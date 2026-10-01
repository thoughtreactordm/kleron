---
taskId: 01M37R55QC34XZZSR40BHXW83F
title: >-
  Forced isolation on non-git projects: offer git init on open, block chat if
  declined
status: in-review
priority: medium
labels:
  - experience-modes
  - git
  - worktrees
  - safety
workstream: WS24
workstreamId: WS24-12
dependsOn:
  - 01M37R44GZFKZEFJSY12MCTCYK
effort: medium
order: 2
created: '2026-09-23T18:23:57.161Z'
updated: '2026-09-29T19:11:33.813Z'
---
**Goal:** Close the isolation gap for non-git folders. Worktrees need git. Today a non-git project gets a "Worktree creation failed — agent will run in project root" toast (`resolveStreamCwd`, `useKickoff.ts`) and runs **unisolated**, which breaks Lite's "always isolated" promise. Spec: [[spec-experience-modes]] § 4.7.

This applies **whenever FAFO is disallowed** (`chat.allowFafo === false`, i.e. Lite by default). Where FAFO is allowed, keep today's warn-and-fallback behavior.

### Scope
- **On project open** (`appStore.openProject` and the projectHandlers validation): if FAFO is disallowed and the folder isn't a git repo, show a one-time `UModal`:
  - Explain: *"Kleron keeps agent changes isolated using git. Initialize a repository here?"*
  - Initialize → reuse the existing `git init` path from `kleron_create_project` / `projectHandlers.ts`, plus an initial commit of the current contents (worktrees need a HEAD). Check `.gitignore` handling so large or binary junk isn't swept in: at least respect an existing `.gitignore`, and consider a sane default one.
  - Not now → the project opens, but chat sends are **blocked** with a clear inline composer notice and an Initialize action. **Never silently fall back to the project root.**
  - Remember the decline per project so the modal doesn't nag on every open. The composer notice persists.
- `resolveStreamCwd` / one-shot kickoff under disallowed FAFO: a worktree-creation failure **blocks the send** with an error (and a retry) instead of falling back to the project root.
- Agent side: `kleron_open_project` on a non-git folder under disallowed FAFO returns guidance ("the user must initialize git") rather than opening silently into a blocked state. Check this against the WS24-4 gate wiring.

### Verify
- In Lite, open a plain folder → modal. Initialize → chat runs in a worktree. Decline → the composer is blocked with an Initialize action. Nimble on the same folder → today's fallback.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.
