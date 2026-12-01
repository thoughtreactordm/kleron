---
taskId: 01M8QD1B5VV37MVA1NNTCYF12G
title: >-
  Providers: merge Accounts, Providers and Agent runtimes into one tab with an
  "Agents and models" drill list
status: in-review
priority: medium
labels:
  - settings
  - providers
  - navigation
workstream: WS45
workstreamId: WS45-16
dependsOn:
  - 01M8QD0DGRPEM024TMWW6Z7FQ7
order: 6
created: '2026-11-30T23:35:57.369Z'
updated: '2026-12-01T03:28:27.138Z'
---
Implements `spec-settings-providers` **PR1–PR5** and the Settled-at-lock naming. This is the shell only; the brand pages are WS45-17.

**Scope**
- One "Providers" tab replaces `SettingsAccounts.vue`, `SettingsProviders.vue` and `SettingsAgentRuntimes.vue`. The `accounts`, `providers` and `agents` sections merge (PR1). Update `SETTINGS_SECTIONS`, the hand-maintained tab map in `SettingsContent.vue`, `metadata.ts` section ids, and every `openSettingsAt` caller, palette entry and toast action that targets the old sections. Grep for them all, because changed ids break navigation silently.
- Page order (PR2): agent settings (`agents.planFlow.enabled`, `agents.showBackgroundTasks`), then the providers list, then Key storage (keyring status row and `secrets.allowPlaintextFallback`). The keyring-unavailable `UAlert` sits at the top.
- "Agents and models" is an `InventoryList` in drill mode (PR3), grouped into Agent CLIs, API gateways and Local, with no count badge. Usable brands come first in a group, and off or not-installed brands sink to the bottom.
- Rows (PR4, PR5): dimmed glyph, name, access line, `StatusDot` fed from `AccountState` (ok, attention, off, busy "Checking…", failed), one action button directly left of the status, and `›`.
- Drilling into a brand uses the WS45-11 shell with the breadcrumb "Agents & providers › [glyph] Brand" (PR6). Until WS45-17 lands, the brand page can host the existing per-brand controls as they are.
- Where they're available, use the capability store (`cli.claude`, `cli.codex`, `cli.cursor`, `cli.kiro`) for detection instead of new probes.

**Serialize with:** the Routing cards (WS45-12 and WS45-15) also edit `metadata.ts` and the section map. Don't run them in parallel.

**Done when:** the old three tabs are gone, every former navigation target lands on the right place in Providers, and the list shows live status. Lint, typecheck and tests pass.
