---
taskId: 01M37NZW384157GRC2HDZB3SRY
title: >-
  Mode switcher UX: Settings section, palette command, switch summary modal,
  Customized badges + reset-to-mode-default
status: in-review
priority: medium
labels:
  - experience-modes
  - settings
  - ui
workstream: WS24
workstreamId: WS24-6
dependsOn:
  - 01M37NY917H47P08CM6HTA4F7F
  - 01M37NYMQ61EXPDW0ZKSRNB4B3
effort: medium
order: 5
created: '2026-09-23T17:46:06.310Z'
updated: '2026-09-29T17:21:40.988Z'
---

**Goal:** Let users switch modes after onboarding and see where they have diverged from their mode. Following the standing policy, this ships with its palette entries, search entries, and settings UI. Spec: [[spec-experience-modes]] § 4.6.

### Scope

- **Settings → General:** an "Experience mode" section at the top of `SettingsGeneral.vue`. It shows the three modes (reuse the WS24-5 card component or its copy), the active one selected, and a "N settings customized" count linking to the list. Add `useSettingsSearch.ts` entries.
- **Palette:** "Switch experience mode…" (a sub-list of the three modes) and "Show customized settings" (`src/shared/commands.ts` / `usePanelCommands.ts`).
- **Switch summary modal** (`UModal`), shown before applying a switch:
  - Panels and features gained or lost: the diff of `resolveModeDefaults(from)` vs `(to)`, **after** applying overrides, so it lists only effective changes.
  - Open panels that will close.
  - "Your N customizations are kept", with an optional "also reset my customizations to the new mode's defaults" checkbox (unchecked by default).
- **Badges:** tier-gated settings show a small `UBadge` in the `UFormField` hint slot: _Customized_ when the key is in `overrideKeys`, and otherwise nothing (or a subtle _<Mode> default_ on hover). Clicking Customized offers "Reset to mode default" (calls `settingsStore.reset`, which is mode-aware after WS24-1).
  - Implement it once as a small shared component (e.g. `SettingTierBadge.vue`) taking the key, and drop it into the gated controls across the settings tabs. No per-tab bespoke markup.
- The Panels list in `SettingsLayout.vue` gets per-panel enable switches for `panels.enabled.*` (with badges), so users can turn individual panels on and off.

### Verify

- Lite → enable Git (Customized badge appears) → switch to Advanced: the summary lists the gains and not Git, and the Git override is kept. Switch back to Lite with the reset checkbox ticked → Git is off again.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off

Push → in-review. Needs human GUI verification.
