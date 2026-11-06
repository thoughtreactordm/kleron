---
taskId: 01M6H6GCWQP39R54VD7WWY8XC8
title: Notifications settings tab + toast-position move
status: in-progress
priority: medium
labels:
  - 0.27.1
  - settings
  - notifications
workstream: WS34
workstreamId: WS34-2
dependsOn:
  - 01M6H6G668YYNHJ8ZAR4J94K9F
order: 125
created: '2026-11-03T17:15:00.372Z'
updated: '2026-11-06T04:14:11.965Z'
---
Spec: [[spec-notifications]] §3.3.

**Goal:** one place where users control notifications, plus moving the toast-position setting out of Wellbeing, where it is hidden.

### Scope
- New section `notifications` in `src/shared/settings/sections.ts`, mapped in `SECTION_COMPONENTS` (`SettingsContent.vue:128`). New `SettingsNotifications.vue`, built from Nuxt UI primitives in the style of the other tabs:
  - **In-app**: toast position.
  - **Desktop**: master switch, "When" (`Only when Kleron isn't focused` / `Always`), and per-type switches. On macOS with an unsigned build, a one-line note that notifications fall back to in-app toasts.
  - Leave a slot for the **Phone (ntfy)** group; WS34-4 fills it.
- Key move: `wellbeing.toastPosition` → `notifications.toastPosition`, as a `migrate.ts` move following the `ouro.codexCloudEnvId` pattern (`:208-217`). Update `App.vue:216`. Remove the control from `SettingsWellbeing.vue`.
- `SettingsFamiliar.vue`: remove the desktop-notifications switch and add a one-line link to the Notifications section.
- Command palette:
  - "Open Notification Settings".
  - "Send Test Notification": one OS notification that ignores the gate; it sends ntfy too once WS34-4 lands.

### Done when
- Toast position is set from the Notifications tab and applies to all toasts.
- An existing `wellbeing.toastPosition` value survives the migration (unit test).
- `npm run lint && npm run typecheck` pass.
