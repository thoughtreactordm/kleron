---
taskId: 01M6H6G668YYNHJ8ZAR4J94K9F
title: 'Notifications service, OS channel, focus gate'
status: in-progress
priority: high
labels:
  - 0.27.1
  - main
  - notifications
workstream: WS34
workstreamId: WS34-1
order: 125
created: '2026-11-03T17:14:53.509Z'
updated: '2026-11-06T03:53:39.294Z'
---
Spec: [[spec-notifications]] §3.1, decisions N1, N4, N5, N9.

**Goal:** one main-process notifications service that every event type goes through. This card covers the OS channel; ntfy arrives in WS34-4.

### Scope
- `src/shared/notifications.ts`: the `NotificationType` and `NotifyRequest` types (spec §3.1).
- `src/main/services/notifications/os.ts`: promote `showOsNotification` from `src/main/familiar/notifier.ts`.
  - Pass the app icon.
  - Keep the `shown` set (click handlers die if the notification is garbage-collected).
  - One live notification per target: close the previous one for the same conversation.
- `src/main/services/notifications/index.ts`: `notify(req)`.
  - Read settings on every call.
  - Focus gate: `BrowserWindow.getFocusedWindow() === null`, unless `notifications.os.when === 'always'`.
  - Per-type switches.
  - Toast-broadcast fallback when the OS fails (N9).
  - Click: focus the main window and send `notifications:activate` with `target`.
- IPC `notifications:notify` (renderer → main) and `notifications:activate` (main → renderer), plus preload `window.api.notify` / `onNotificationActivate`. The renderer handler opens the conversation through the existing open-chat path.
- Settings keys (schema, metadata with tiers, defaults, types): `notifications.os.enabled` (`{ min: 'lite' }`), `notifications.os.when`, `notifications.os.{attention,turnComplete,turnError,familiar,wellbeing}` (`'ungated'`, each with a one-line reason comment).
- Migration: `familiar.desktopNotifications` → `notifications.os.familiar`.
- Familiar: `notifier.ts` and `uptime.ts` call the service for the OS half. Familiar's hidden-window test becomes the focus gate. Tray badge and connector delivery stay in Familiar.

### Out of scope
- The Settings UI (WS34-2).
- ntfy (WS34-4).
- Wiring chat and wellbeing events (WS34-3).

### Done when
- Unit tests cover the gate and the switch matrix.
- With Kleron unfocused (e.g. on another Hyprland workspace), a Familiar approval raises an OS notification instead of an in-app toast.
- `npm run lint && npm run typecheck` pass, and `modes.test.ts` passes.
