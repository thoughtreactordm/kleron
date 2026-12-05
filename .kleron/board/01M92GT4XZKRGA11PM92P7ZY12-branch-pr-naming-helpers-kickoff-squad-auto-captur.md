---
taskId: 01M92GT4XZKRGA11PM92P7ZY12
title: 'Branch & PR naming helpers, kickoff/squad auto-capture & multi-repo targeting'
status: in-review
priority: medium
labels:
  - phase-1
  - git
workstream: WS50
workstreamId: WS50-4
dependsOn:
  - 01M92GRSMN6JS8MPS9GHSYZZK9
order: 0
created: '2026-12-05T07:13:34.652Z'
updated: '2026-12-05T08:27:01.834Z'
---
Spec: [[spec-kanban-v2]] §4.2 (V5, V8, V10).

Pre-fill branch names and PR titles/footers from card/workstream `ticketKey`, auto-capture `branch` and `prUrl` back onto cards during kickoff and Squad runs, and target the card's `repo` folder in multi-repo workspaces.

## Scope

- **Pure naming helpers (`src/shared/kanbanGit.ts`)**:
  - `effectiveTicketKey(card, workstream?)` → `card.ticketKey?.trim() || workstream?.ticketKey?.trim() || undefined`.
  - `suggestCardBranchName(card, workstream?, type = 'feat')`:
    - When a ticket key is present: `<type>/<KEY>-<slug>` (e.g. `feat/PROJ-123-add-pagination`).
    - Fallback without ticket key: `<workstream-tag-lower>/<slug>` when assigned to a workstream, else `<type>/<slug>`.
    - Sanitizes invalid git ref characters and bounds slug length cleanly.
  - `formatCardPrMeta(card, workstream?)` → `{ title, footer }` that includes `<KEY>` (e.g. `PROJ-123: <title>` and footer `Refs: PROJ-123`) so Jira/Linear's native GitHub/GitLab integrations auto-link PRs with zero outward tracker API calls.
  - Reuse / export PR number/label parsing helper if shared with WS50-3.
- **Worktree & multi-repo targeting (`src/main/git/WorktreeService.ts`, `src/main/ipc/worktreeHandlers.ts`, `src/shared/ipc/contract.ts`, `src/preload/domains/`)**:
  - Allow `createWorktree` to accept an optional `branchName?: string` (falling back to the existing `wt/<ts>-<hash>` when omitted, deduplicating if the branch already exists) and an optional `folderPath?: string` (using `createGit(folderPath)` so multi-folder workspaces create the worktree in the card's target repo rather than only the active repo).
  - Ensure `listWorktrees` recognizes these named card worktrees (reuse existing `worktreeDirFor` convention from `src/shared/familiar/squad.ts`).
- **Kickoff wiring (`src/renderer/src/composables/useKickoff.ts`)**:
  - In `kickoffCard`:
    - Look up the card's workstream from `useWorkstreamsStore()` and compute the suggested branch (`card.branch || suggestCardBranchName(card, workstream)`).
    - When `card.repo` matches a folder in `useWorkspaceStore().folders`, target that folder's path for the worktree/session cwd.
    - After worktree creation, auto-capture `wt.branch` onto `card.branch` via `kanbanStore.updateCard` (if not already set).
    - Include the effective `ticketKey`, `branch`, and PR title/footer hint in `buildKickoffPreamble` so agents name commits/PRs cleanly when asked to open a PR.
- **Squad auto-capture (`src/main/familiar/squad/SquadRouting.ts`, `src/main/familiar/squad/squadPump.ts`)**:
  - When a Squad job creates its worktree branch or detects a `prUrl` (`findPrUrl`), write `branch` and/or `prUrl` back onto the bound `KanbanCard` via `kanbanServiceFor(spaceRoot).updateCard(...)` (best-effort, non-blocking).
- **Manual-first card actions & palette (`KanbanCardPopover.vue`, `KanbanCardView.vue`, `useKanbanCommands.ts`)**:
  - Manual-dev actions (zero AI required, V5):
    - **Create branch** on a card (pre-filled with `suggestCardBranchName`, calls `git:createBranch` in the card's target repo or active repo, and saves `card.branch`).
    - **Copy branch name** and **Copy PR title/footer** (with toast confirmation and `notifyError` on failure).
  - Register matching command palette entries in `useKanbanCommands.ts`.
- **Tests**:
  - Unit tests for `suggestCardBranchName` and `formatCardPrMeta` (with card `ticketKey`, workstream `ticketKey`, both, neither, special chars, long titles).
  - `WorktreeService` test for custom `branchName` + `folderPath`.
  - `kickoffCard` test verifying `card.branch` auto-capture and multi-repo folder targeting.

## Done when

Kickoff and manual branch creation pre-fill `<type>/<KEY>-<slug>` and auto-capture `card.branch`; multi-repo cards target their `card.repo` folder; Squad runs write `branch`/`prUrl` back onto cards; PR title/footer helpers include the ticket key; `npm run lint && npm run typecheck && npm run test:run` pass.

**Sequencing:** After WS50-1. Parallel with WS50-2 and WS50-3 (watch small shared touchpoints in `useKanbanCommands.ts` with WS50-2 and `KanbanCardView.vue` with WS50-3; `src/shared/ipc/contract.ts` touches `worktree:*` vs WS50-2's `kanban:*`). Branch: `ws50/branch-pr-helpers-capture` off `0-29-0/integration`.
