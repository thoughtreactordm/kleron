---
taskId: 01M8QY18HB84MATQTWQ64PVGH6
title: 'Squad: merge the Familiar tab in, page order, caps and pings from metadata'
status: in-review
priority: high
labels:
  - settings
  - squad
  - navigation
workstream: WS45
workstreamId: WS45-21
order: 11
created: '2026-12-01T04:33:00.457Z'
updated: '2026-12-01T05:22:05.983Z'
---
Implements [[spec-settings-squad]] **SQ1, SQ2, SQ7, SQ8**, plus SQ9's search rule for the groups this card touches.

**Merge (SQ1)**
- `familiar.enabled`, `familiar.closeToTray`, `familiar.startAtLogin` and the login-item `UAlert`s move from `SettingsFamiliar.vue` into the Squad tab. Delete `SettingsFamiliar.vue`, the `familiar` entry in `SETTINGS_SECTIONS` and the tab map in `SettingsContent.vue`, and re-home every key's section in `metadata.ts`.
- Re-point `usePanelCommands` (`openSettingsSection('familiar')`) and any other caller, palette entry or deep link.
- Mount `SquadActivateModal` once. The master switch and the "Familiars are off" `UAlert` both open that one instance.
- Section description and keywords: drop the GitHub token, keep the familiar/tray/login search terms.

**Page order (SQ2)**
- Familiars (master switch) · Squad (the roster, unchanged here) · Caps · Pings · Chat app · Memory · App (tray, login).
- Group headings use `type-section-label` without `text-muted`.
- One rule for "Familiars off" across the tab: hide dependent groups or disable them.

**Caps and pings (SQ7, SQ8)**
- Render them from the metadata `squad` group with `vis()`, `label()` and `desc()`. Remove `CAP_KEYS`, `PING_KEYS` and the `META` object.
- Every cap is a `UInputNumber` with its clamp. Blank input resets to the default instead of being silently dropped.
- `familiar.squad.allowanceUsdPerWeek`: the Caps row, `SquadMeet.vue` and `hub/RaiseAllowancePopover.vue` write through one setter and share the label and clamp.

**Done when:** one Squad tab holds everything, nothing opens the old `familiar` section, searching "tray", "login" or "familiar" lands on Squad, and no hand-listed key arrays remain. Lint, typecheck and tests pass.
