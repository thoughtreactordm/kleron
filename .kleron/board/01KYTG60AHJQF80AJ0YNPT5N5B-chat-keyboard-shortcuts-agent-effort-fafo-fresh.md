---
taskId: 01KYTG60AHJQF80AJ0YNPT5N5B
title: 'Chat keyboard shortcuts: agent, effort, FAFO, fresh'
status: todo
priority: medium
labels:
  - renderer
  - chat
  - shortcuts
workstream: WS16
workstreamId: WS16-11
workstreamDependsOn:
  - WS10
dependsOn:
  - 01KYTG2WS0P0D73D0F626SAMMA
effort: low
order: 29
created: '2026-07-30T21:51:40.880Z'
updated: '2026-07-30T21:51:40.880Z'
---
**Agent:** _tbd_ (effort: low) · every other chat control is keyboard-reachable except the ones you change most.

**Goal:** Agent selection, effort selection, FAFO and Fresh mode are all reachable without the mouse, following the pattern permission mode already set.

### Current state (verified)
- Permission mode is the reference implementation: `cyclePermissionMode()` (`stores/chat.ts:~700`) advances through a **brand-aware** cycle — `PERMISSION_MODE_CYCLE = ['default','auto','plan']` filtered by `adapter.capabilities.permissionModes`, so Codex correctly offers only Auto ⇄ Plan. It is already bound to a shortcut and a palette entry.
- `AgentSelectorBar.vue` exposes agent (`:10`), effort (`:60-79`), permission mode (`:124-163`), FAFO (`v-model="chatStore.fafoMode"` `:153`) and Fresh (`settingsStore.set('chat.freshMode', v)` `:186`) — all mouse-only apart from permission mode.
- Effort levels are brand-filtered already: `max` and `ultracode` are Claude-only.

### Scope
- **Agent**: open the agent picker focused for keyboard nav rather than blind-cycling — the agent list is long and cycling through it mid-thought is worse than a picker. Reuse the palette's `chat` mode if it already lists agents (it does — `agents.value` feeds a group in `CommandPalette.vue`), so this may be a binding plus a focus fix, not new UI.
- **Effort**: cycle up / cycle down, brand-filtered exactly like `cyclePermissionMode` — do not offer `max`/`ultracode` on a non-Claude brand ([[CLAUDE.md agent integrations]]).
- **FAFO** and **Fresh**: plain toggles.
- Every toggle needs **visible confirmation** — these change what the next turn does, and a silent keystroke that flips FAFO is a footgun. Reuse whatever the permission-mode toggle already surfaces (toast or bar flash); do not invent a second feedback mechanism.
- Register through the same path `App.vue` uses for the existing chat shortcuts so they land in the shared composable the pop-out card extracts (coordinate: whichever lands first defines the location).
- Standing policy: each shortcut ships with a command palette entry and a settings/shortcut-reference entry.
- Shortcut choice: audit against the existing bindings before picking. Do not shadow an OS or Nuxt UI binding.

### Verify
- Each shortcut works with focus in the prompt textarea and with focus elsewhere in the chat panel — and does **not** fire while typing into an unrelated input.
- Effort cycling on Codex/Cursor never lands on `max` or `ultracode`.
- Each toggle shows visible feedback.
- Shortcuts respect the per-chat isolation from the dependency card — cycling effort in chat A does not change chat B.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on the per-chat isolation card (`ws16/per-chat-selection`) — binding shortcuts to globals first would just make the leak faster to trigger. Related to WS10. Branch `ws16/chat-shortcuts`. Push → in-review.
