---
taskId: 01M7WQX57W69FA2BXTH4C68R49
title: 'Widget creation UX: promote artifact, eject from inspector, templates'
status: done
priority: medium
labels:
  - p4
workstream: WS3
workstreamId: WS3-22
dependsOn:
  - 01M7WQWSSQ0QP3SGNPWXSJ6APH
  - 01M7WQWZ8RD7TQVBAWEN16QBTP
branch: vivi/ws3-22-widget-creation-ux-promote-artifact
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/27'
order: 34
created: '2026-11-20T15:06:24.890Z'
updated: '2026-12-07T01:24:27.928Z'
---
Spec: [[spec-widget-sdk-inspectors]] (§4.6 items 1, 2, 6). Related: [[spec-artifacts]].

Building a widget becomes refining something that already works, not starting from a blank page.

## Scope
- **Promote an artifact to a widget:** an action on HTML artifacts that generates a v2 `manifest.json`, drafts permissions from the artifact's `meta.network`, shows the consent screen, then writes to `.kleron/widgets/` (project, pre-trusted by this action) or `~/.kleron/widgets/` (global). Rewrite the artifact's network calls if needed.
- **Eject from an inspector:** "Customize view" scaffolds a project-local widget wired to that type (`model.read: [typeId]`, an entry using `kleron.model.query` and `kleron.select`, the UI kit) and opens it next to the inspector.
- **Local templates** shipped in the app: table with detail, timeline, graph, media grid. Used by eject and by a "New widget…" palette command.
- No marketplace. Sharing is by repo or a folder export that includes its hash.

## Done when
- In the dev instance: promote an agent-made artifact into a working panel widget; eject the fixture's table into a widget and change it.
- Palette entries exist for "New widget…" and "Customize view".
