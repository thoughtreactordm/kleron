---
taskId: 01M3WX25TM5RE2X8P9AV1FS16X
title: >-
  Native ACP permission bridge: session/request_permission → option-list card,
  policy pre-check, autopilot ↔ permission mode
status: in-review
priority: high
labels:
  - kiro
  - acp
  - permissions
  - security
workstream: WS28
workstreamId: WS28-7
dependsOn:
  - 01M3WX130JPF24032S4EJ1QPCP
  - 01M3WX0EMJM9ANR5D9CVRDMDHG
effort: high
order: 1
created: '2026-10-01T23:33:44.913Z'
updated: '2026-10-02T01:48:46.368Z'
---
**Goal:** Kiro's mid-turn permission requests use Kleron's existing permission cards, using the option-list contract from WS28-3. Kleron's command policy runs before the user ever sees a shell request. Spec: [[kiro-cli-acp-integration]] § Permissions and security, KIRO-5.

### Scope
- `src/main/adapters/kiro/permissions.ts`:
  - Correlate the JSON-RPC request id, ACP session id and `toolCallId`.
  - Emit `agent:permission-request` with `options` exactly as Kiro supplied them. Treat `_meta.kiro.consent` and MCP annotations as display-only and never use them for authorization.
  - Reply with the selected `optionId`.
- **Policy pre-check:** shell and write requests go through the shared execution helper (owned by WS28-6). A Kleron denial auto-replies with the `reject_once` option and shows the card with `policyDenied`. The UI cannot override it.
- **Permission modes ↔ Kiro `autopilot`** (`autopilot` is a session config option that defaults to **on**, per WS28-1):
  - Kleron `default` → `autopilot: off`, so Kiro asks for permission.
  - Kleron `auto` → `autopilot: on`, but shell/write still runs through the policy pre-check or the client gate. Confirm this matches the WS28-1 enforcement decision.
  - Kleron `plan` → the advertised `plan` mode (WS28-9).
  - Respect `chat.allowAutoPermission` (WS24-9): a disallowed `auto` resolves to `default`.
  - Apply via `_meta.kiro` on new/load and `session/set_config_option` on toggle.
- **Lifecycle:**
  - Cancel/stop answers pending requests with `cancelled`.
  - Refuse a second blocking request per conversation using the existing admission control rather than stacking cards.
  - A stale response for an already-settled request is a logged no-op.
- Kiro/user deny decisions are never weakened. `*_always` options are hidden (WS28-3), so persistent consent is never selected.

### Tests
Fake ACP agent cases:
- allow-once, reject-once
- policy denial
- cancel mid-request
- duplicate blocking request
- stale response
- autopilot mapping per mode (including a disallowed auto)
- no request ever hangs

### Verify
- Live in Default mode: Kiro asks before an edit and a shell command; approve one, deny one. In Auto mode, edits run without cards, but a policy-denied command is still refused.
- `npm run lint && npm run typecheck` + vitest green.

### Lifecycle / sign-off
Push → in-review. Needs human security review and GUI verification.
