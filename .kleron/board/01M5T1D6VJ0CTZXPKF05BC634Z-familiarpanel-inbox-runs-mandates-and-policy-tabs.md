---
taskId: 01M5T1D6VJ0CTZXPKF05BC634Z
title: 'FamiliarPanel: Inbox, Runs, Mandates and Policy tabs, palette and shortcut'
status: in-progress
priority: medium
labels:
  - familiar
  - ui
workstream: WS31
workstreamId: WS31-13
dependsOn:
  - 01M5T1BBW99CJYJ547XQG0TFP3
effort: high
order: 3
created: '2026-10-25T17:23:21.072Z'
updated: '2026-10-26T18:49:43.590Z'
---
**Goal:** Build the panel where you approve things, watch runs and manage mandates. The renderer only shows state and sends decisions (§5.1). Spec: [[spec-familiar]] §5.10, §5.8, §6, §7, D12, D14.

### Scope
- **FamiliarPanel**, docked right, Advanced only (panel `minTier` = advanced; tier metadata per the AGENTS.md experience-mode rules). Build it with Nuxt UI `UTabs`, `UTable`, `UCard`, `UBadge`, `UModal`, `USelect` and `UForm`, with no scoped CSS ([[nuxt-ui-no-scoped-css]]).
  - **Inbox:** approvals showing the exact action and payload, with Approve and Deny. Also notices and recovery items (Resume, Discard, Open). Approvals are async, so a decision never waits on a tool call (D14).
  - **Runs:** state, mandate, trigger, cost and the recovery record, plus a compact event timeline from `run_events`. Continue in chat is P2, so leave it out.
  - **Mandates:** create or edit a project mandate (project root, goals card filter, exclusions, allowance, routing profile, tier overrides), then approve, pause and resume it. Changes to the schedule, allowance or tiers need re-approval (§7). Use a `UForm` in P1; drafting a mandate in chat comes later.
  - **Policy:** the global tier table from §6, with `money` and `config` locked to `never`, plus each mandate's overrides.
- **Command palette:** "Familiar: Open inbox", "Run now…", "Pause all", "Resume" and "New mandate".
- **Shortcut:** open the inbox. Check for conflicts against the shortcut audit.
- **Errors:** every action that fails reports through `notifyError` with what failed, why, and a remedy (AGENTS.md error handling).
- Pin the props and data shapes first, using the shared types from the FamiliarHost card, so this can run in parallel with the RunEngine card.

### Verify
- With the host running against a seeded store, every tab renders and approving or denying round-trips through IPC.
- The panel is unavailable below Advanced and while `familiar.enabled` is off.
- `npm run lint && npm run typecheck`. GUI check in your dev instance.

### Lifecycle / sign-off
PR into `0-27-0/integration`. Push, then In Review.
