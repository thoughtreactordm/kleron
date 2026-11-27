---
taskId: 01M7WQVKYG7PM12QM5HKAN4DDB
title: Widget consent screen and re-approval when permissions grow
status: backlog
priority: medium
labels:
  - p1
  - hardening
workstream: WS3
workstreamId: WS3-14
order: 34
created: '2026-11-20T15:05:34.414Z'
updated: '2026-11-27T16:56:20.929Z'
---
Spec: [[spec-widget-sdk-inspectors]] (W5, P1).

Today enabling a widget is a bare toggle, and Settings → Widgets doesn't show what it can do.

## Scope
- Settings → Widgets lists each widget's permissions in plain language (e.g. "Can reach api.example.com", "Can save files in its own folder", "Can read your theme and editor font"). One mapping in `src/shared/widgetPolicy.ts`, reused by the P3 trust prompt.
- Enabling a widget shows those permissions in a `UModal` and records the approved permission set.
- On discovery, a manifest whose permissions **exceed** the approved set is disabled and flagged "Needs re-approval", with the difference shown. Narrowed permissions apply silently.
- Where approvals are stored: main-side, next to the widget registry (not in the widget's own `data/` folder).

## Done when
- Unit tests: the approval diff (added, removed, unchanged), and that a widget with expanded permissions doesn't load.
- Enable → modal → approve works in the dev instance; editing a manifest to add a network host disables it until re-approved.
