---
taskId: 01M1PD28CQ671XT56FZY8FBVBD
title: 'GitCommitBox rework: free the textarea, UFieldGroup commit control'
status: in-review
priority: high
labels:
  - git
  - panel
  - bug
workstream: WS19
workstreamId: WS19-6
dependsOn:
  - 01M1PD1YXPX1VSKPP2QK07FTMB
order: 2
created: '2026-09-04T14:27:20.086Z'
updated: '2026-09-04T16:59:16.376Z'
---
Two live defects in `src/renderer/src/components/git/GitCommitBox.vue`.

**1. Draft overlays the commit message.** The Draft button sits in the `UTextarea`'s `#trailing` slot, so typed text runs under it.

**2. The dropdown duplicates its own button.** The primary button emits `primary-action`, which resolves to *push* when unpushed commits exist and nothing is staged — the same thing the dropdown's `Push` entry does. The dropdown offers nothing distinct.

## Target

```
┌────────────────────────────────────────┐
│ feat: describe your change             │   ← full width, nothing overlaying
│                                        │
└────────────────────────────────────────┘
[✨ Draft]                    [ Commit |▾]   ← Draft on its own row; UFieldGroup right
```

- Draft moves out of `#trailing` onto a control row beneath the textarea.
- The commit control becomes a **`UFieldGroup`** of two buttons: a stateful primary and a **dedicated dropdown trigger**. The dropdown is no longer a passenger on the primary — clicking the chevron must never fire an action.
- Primary label stays stateful as today: `Commit` → `Commit & Push` → `Push (N)` → `Publish Branch`, driven by staged files, unpushed count and upstream.
- Dropdown offers **distinct** actions, always available regardless of what the primary currently reads: `Commit`, `Commit & Push`, `Push to remote`, `Publish branch`, `Amend last commit`.

`Push to remote` also gets a command palette entry — it is the thing currently done by hand in a terminal.

## Verify

Clicking the chevron never commits or pushes. `Push to remote` works with staged changes present. Commit message text is never occluded at any panel width. `npm run lint && npm run typecheck`.

Spec §6, §9 — `.kleron/wiki/spec-workspaces.md`
