---
taskId: 01M7WQWZ8RD7TQVBAWEN16QBTP
title: 'Widget authoring kit: typed SDK, mock host, UI kit CSS, dev-loop tools'
status: done
priority: medium
labels:
  - p4
workstream: WS3
workstreamId: WS3-21
dependsOn:
  - 01M7WQWEER918JKY6JGAC1D4M0
branch: vivi/ws3-21-widget-authoring-kit-typed-sdk-mock-host
prUrl: 'https://github.com/thoughtreactordm/kleron/pull/23'
order: 30
created: '2026-11-20T15:06:18.773Z'
updated: '2026-12-07T00:45:57.793Z'
---
Spec: [[spec-widget-sdk-inspectors]] (§4.6 items 3–5).

Make widgets easy for people and agents to build correctly, so agents don't invent the SDK and their widgets match the app.

## Scope
- `kleron-widget.d.ts` for the v2 SDK, served at `kleron-widget://<id>/__kleron.d.ts` and kept in the repo as the source of truth.
- A mock host (`@kleron/widget-testing`, local package) so widget logic can be unit-tested outside Kleron.
- UI kit: `kleron-widget://<id>/__kleron.css` with base classes for buttons, inputs, tables, badges and empty states, built on the theme variables already pushed to widgets and styled to match Nuxt UI.
- Dev-loop tools (gated, in `KLERON_TOOLS`):
  - `kleron_widget_reload(id)`
  - `kleron_widget_logs(id)`: console output, errors and unhandled rejections forwarded from widgets in dev mode
- Update `docs/widgets/README.md` and the `docs/widgets/skills/build-kleron-*-widget.md` wizards to v2. Add a wiki reference doc agents can read with `kleron_wiki_read`.

## Done when
- An agent, given only the reference doc, builds a working v2 widget against the fixture and checks it with the reload and logs tools.
- The UI kit renders correctly in light and dark themes.
