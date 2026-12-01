---
taskId: 01M8QY18HB84MATQTWQ64PVGH6
title: 'Squad: merge the Familiar tab into Squad, one activate modal, page order'
status: backlog
priority: high
labels:
  - settings
  - squad
  - navigation
workstream: WS45
workstreamId: WS45-21
order: 60
created: '2026-12-01T04:33:00.457Z'
updated: '2026-12-01T04:33:00.457Z'
---
Implements [[spec-settings-squad]] **SQ1, SQ2**.

**Scope**
- Merge the `familiar` section into `squad` (SQ1): `familiar.enabled`, `familiar.closeToTray`, `familiar.startAtLogin` and the login-item `UAlert`s move from `SettingsFamiliar.vue` into the Squad tab; delete `SettingsFamiliar.vue` and the `familiar` entry in `SETTINGS_SECTIONS` and the tab map in `SettingsContent.vue`. Re-home every key's section in `metadata.ts`. Re-point `usePanelCommands` (`openSettingsSection('familiar')`) and any other caller, palette entry or deep link.
- Mount `SquadActivateModal` once. The master switch and the "Familiars are off" `UAlert` both open that one instance.
- Section description and keywords: drop the GitHub token, keep the familiar/tray/login search terms.
- Page order (SQ2): Familiars (master switch) · Squad (roster, unchanged here) · Caps · Pings · Chat app · Memory · App (tray, login). Group headings `type-section-label` without `text-muted`. One rule for "Familiars off" (hide or disable dependent groups) used across the tab.

**Done when:** one Squad tab holds everything, nothing opens the old `familiar` section, search for "tray", "login" or "familiar" lands on Squad. Lint, typecheck and tests pass.
