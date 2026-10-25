---
taskId: 01M5T1B0EWN5312YS46ZGTWF1J
title: 'PolicyGate core: action classifier, tier table and one-shot grant matching'
status: in-progress
priority: high
labels:
  - familiar
  - security
workstream: WS31
workstreamId: WS31-6
effort: high
order: 3
created: '2026-10-25T17:22:08.986Z'
updated: '2026-10-25T18:00:21.242Z'
---
**Goal:** Build the electron-free core that decides what happens to every tool call in a Familiar run: classify it into an action class, look up its tier, and check it against any one-shot grant. This is pure logic with no brand wiring (that's the next card), so it's fully unit-testable. Spec: [[spec-familiar]] §5.7, §6, D13, D14, §14.1 item 4, §14.2.

### Scope
- **Module:** `src/main/familiar/policy/`. Electron-free, so vitest can reach it ([[vitest-no-electron-stub]]).
- **Normalized input:** one shape every brand maps into, holding `brand`, the tool name, the input, an MCP server identity (when present), `cwd`, the worktree root and the main checkout root.
- **Classifier**: deterministic code, never a model call. It maps a call to one of the §6 classes: `read`, `worktree-write`, `run-checks`, `shell-other`, `pm-write`, `draft`, `push`, `open-pr`, `comment`, `merge`, `send`, `spend-over`, `card-done`, `config`, `money`.
  - **Shell:** split chained commands (`&&`, `;`, `|`, `||`, and Kiro's `cd … &&` prefix) and classify every segment. The strictest segment wins.
  - **Git and gh:** `git push`, `gh pr create`, `gh pr merge` and `gh pr comment` map to their classes. Read-only `gh` (`pr view`, `run list`, …) is `read`.
  - **Writes:** inside the Familiar worktree is `worktree-write`. Anywhere else, including the main checkout, is `merge` (D15).
  - **Codex `apply_patch`:** parse the `*** Add File:`, `*** Update File:` and `*** Delete File:` paths.
  - **`ToolSearch`:** `read`, even though it names MCP tools.
  - **Kleron tools:** `kleron_kanban_move_card` to `done` is `card-done`, and `kleron_change_settings` is `config`.
  - **Connectors:** classify `mcp__claude_ai_*` by exact name using the §14.2 tables. Unknown connector tools and unknown tools are `ask`.
  - **`run-checks`:** only commands on the allowlist.
- **Tier lookup:** the hard-coded `never` set (`money`, `config`) comes first, then the mandate override, then the global default table from §6.
- **Grants (D13):**
  - A grant names the action class, the branch or PR number, and the remote, and it can be used **once**.
  - Even with a grant, these stay denied: `-f`, `--force`, `--force-with-lease`, `--delete`, `--mirror`, `--all`, refspecs that push to a different ref, and `gh pr merge --admin`.
  - Connector grants match the tool name plus a payload hash.
- **Decision output:** `allow`, `allow-report`, `deny-queue` (which carries the approval payload) or `deny`. Each carries a reason the brand adapters can show to the model.

### Out of scope
- Hook, ACP and HTTP wiring (the next card).
- Approval storage and the inbox (the approvals card).

### Verify
- Table-driven vitest cases for each class and brand shape. Include chained commands, `apply_patch` bodies, unknown MCP tools, and writes to the main checkout.
- Grant tests:
  - An approved `push` of `familiar/x` to `origin` passes once, and the second attempt is denied.
  - `--force`, a different branch and a different remote are all denied.
  - `gh pr merge 42` passes and `gh pr merge 42 --admin` doesn't.
- Hard-coded `never` classes can't be overridden by a mandate.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.
