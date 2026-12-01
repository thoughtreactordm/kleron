---
taskId: 01M8R2M4WHZNK3EDSWY4S65HGH
title: 'Fix 29 audit:typography findings and wire audit:typography into npm run lint'
status: in-review
priority: medium
labels:
  - hardening
  - guardrails
workstream: WS46
workstreamId: WS46-5
dependsOn:
  - 01M8R2M129FEVTPB08VQBFY3HD
order: 0
created: '2026-12-01T05:53:13.615Z'
updated: '2026-12-01T15:25:54.949Z'
---
Spec: [[spec-codebase-hardening]] §4 Stream A → A3, last bullet (placeholder `HYG-5`, D9).

## Scope
- Fix all **29 `audit:typography` findings** across 19 files (move them to the `type-*` utilities).
- Extend `scripts/audit-typography.mjs` to flag raw `font-size: <12px` in `<style>` blocks.
- Wire `npm run audit:typography` into `npm run lint` (`package.json:18`) as a hard error, next to `audit:colours`.

Runs after the CSS cleanup card (`HYG-4`), which removes several of the offending `<style>` blocks. This card also edits `package.json`.

## Done when
`npm run lint` runs the typography audit and passes with 0 findings.
