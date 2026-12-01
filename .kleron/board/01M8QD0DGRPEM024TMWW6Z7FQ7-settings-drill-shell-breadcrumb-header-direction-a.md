---
taskId: 01M8QD0DGRPEM024TMWW6Z7FQ7
title: >-
  Settings drill shell: breadcrumb header, direction-aware transition, return
  glow
status: in-review
priority: high
labels:
  - settings
  - components
workstream: WS45
workstreamId: WS45-11
dependsOn:
  - 01M8Q53CQE36KESQF8BSK5XE02
  - 01M8Q53MYA7VTBZC8TDF8VHZSC
order: 4
created: '2026-11-30T23:35:26.998Z'
updated: '2026-11-30T23:43:35.930Z'
---
Step 2 leftover from `spec-settings-collections`: Routing profiles (RS3, RS6, RS6a, RS6b) and Providers brand pages (PR6) both drill from a list into a detail page. Build the shell once so neither tab rolls its own.

**Scope**
- A shared drill component in `src/renderer/src/components/settings/`. List slot and detail slot. A detail page replaces the list instead of sitting beside it.
- Header: `UBreadcrumb` "{Section} › {item}" replaces the page title. The section crumb is `ULink as="button" raw`. The item crumb is read-only and live, and its fallback label comes from the caller. An actions slot sits on the right (Make default / `⋯` menu for Routing).
- Direction-aware `<Transition mode="out-in">`, about 200 ms in and 150 ms out. It fades instead under `motion-reduce`. Scroll resets on each change. The returning row glows `bg-primary/10` for about 700 ms. The `InventoryList` drill chevron nudges on hover.
- Works with the item-level navigation targets from WS45-3, so `openSettingsAt(section, item)` can open straight into a detail page.

**Out of scope:** converting Routing or Providers. Those are WS45-12 and WS45-16.

**Done when:** a throwaway usage, or a converted tab, drills in and back with the transition, the glow and the breadcrumb, and a navigation target lands on a detail page. Lint, typecheck and tests pass.
