---
taskId: 01M37JWB7VQ64R2R4GFYMQCFW3
title: >-
  Router settings UI: ladder editor, "Suggest from catalog", policy view,
  palette entries
status: in-review
priority: medium
labels:
  - delegator
  - router
  - ui
  - settings
workstream: WS23
workstreamId: WS23-11
dependsOn:
  - 01M37JSSGZFM2H1CD3S9HK0B4Z
  - 01M37JTXBYSRD8KGF8542YANEK
  - 01M37JVCM1E9RCFA39086RN1CZ
effort: high
order: 2
created: '2026-09-23T16:51:45.017Z'
updated: '2026-09-23T23:58:56.648Z'
---
**Goal:** Put every router setting in the UI (AGENTS.md: schema-only settings don't count), and make the tier ladder easy to build. Spec: [[jev-decision-model-integration]] § Settings · § Tier ladder.

### Scope — Delegator settings tab → "Router" section
- An enable switch for `agents.delegator.router.enabled`, with a short description of what auto-routing does.
- **Ladder editor:** four ordered lists (local / cheap / standard / strong).
  - Add models via pickers reusing `useCatalogModels(brand)` (WS11-7) plus the existing Ollama / Claude / Codex / Cursor model lists.
  - Reorder and remove per row. Each row shows capability badges (tools, vision, context length, price per M from WS23-4).
  - `local` only accepts `ollama:*`; enforce this with the WS23-7 validation helper.
  - Flag entries that aren't currently runnable (no key, model not installed).
- **"Suggest from catalog"** is a one-shot action that seeds an **empty** tier set. A non-empty ladder asks to confirm before replacing it, and it never re-assigns silently.
  - installed Ollama models → local
  - the cheapest tool-capable HTTP models → cheap
  - mid-priced → standard
  - frontier → strong

  Uses `pricing` + `tools` + `contextLength`, and only brands whose keys are configured. Keep the heuristic in the router module and unit-test it.
- Controls for `confidenceThreshold` (slider), `preferLocal`, `peerCap`, `escalateOnFailure`, `sessionBudgetUsd`, `dailyBudgetUsd` (the budget keys come from WS23-9) and `exposePreviewTool` (from WS23-12), each with a description.
- A **read-only policy table** rendered from `routingPolicy.ts` (class × complexity → tier).
- `useSettingsSearch.ts` entries for all of the above.
- Command palette per the standing policy: "Delegator: Toggle smart routing" and "Delegator: Open router settings" (`src/shared/commands.ts` / `usePanelCommands.ts`).
- Nuxt UI primitives only (`USwitch`, `USlider`, `UInputNumber`, `USelectMenu`/`UCommandPalette`-style pickers, `UTable`). No scoped CSS. Watch for the Reka Select empty-value trap ([[reka-select-no-empty-value]]).

### Tests
- Unit tests for the suggest-from-catalog heuristic with fixture catalogs (no keys, OpenRouter only, full roster).

### Verify
- Build a ladder from scratch with Suggest → edit → reorder; the router picks it up without a restart. Toggle via the palette.
- Screenshot verification in the live app. `npm run lint && npm run typecheck` + vitest green.

### Parallelization
**Serialize with WS23-9** (settings keys + tab). If WS23-12 hasn't landed yet, omit its toggle and add it there.

### Lifecycle / sign-off
Push → in-review. Needs human GUI verification.
