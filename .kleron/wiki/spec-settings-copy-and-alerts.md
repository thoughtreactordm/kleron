---
title: 'Spec: Settings Copy, Tooltips & Alert Standardization'
created: '2026-12-31T17:59:28.378Z'
updated: '2026-12-31T17:59:28.378Z'
---
# Spec: Settings Copy, Tooltips & Alert Standardization

**Status:** Draft · 2026-12-31 · **Source:** [[hub-2-0-bugs-and-refinement]] · **Related:** [[spec-settings-collections]], [[spec-settings-inventories]], [[spec-hot-settings]]

## 1. Why

Across Kleron's **25 settings tabs**, **372 metadata entries** (`src/shared/settings/metadata.ts`), and **342 `UFormField` rows**, settings pages have accumulated significant visual noise:

1. **Verbose, AI-sounding descriptions inline on every row.** Every `UFormField` renders `:description="desc(key)"` right under the label (`SettingsSection.vue`), and several components append long disclosures or inline examples (e.g. a ~330-character Antigravity terms block in `ProviderBrandSettings.vue`, multi-format explanations in `SettingsKanban.vue`, and implementation-jargon descriptions in `metadata.ts`). Many rows could be self-explanatory with a clearer label alone.
2. **Inconsistent, layout-shifting alerts and status messages.** There are **21 `UAlert`s across 17 settings files** plus scattered bare `<p>` messages for load errors, connection tests, and field validation:
   - "Feature is off" uses `warning` in `SettingsRouting.vue` and `neutral` in `SettingsRouting.vue` (another section), `SettingsSquad.vue`, and `SettingsWellbeing.vue`.
   - `SettingsNotifications.vue` pairs a `warning` color with an info icon.
   - Connection test results use `UAlert` in `RoutingDecisionTransports.vue` vs. colored `<p>` tags in `SettingsKanban.vue`.
   - Load errors use `UAlert` in `SquadChatApp.vue` vs. bare text in `SettingsMcpLibrary.vue`, `SettingsWidgets.vue`, `SettingsOllamaModels.vue`, and `NoctaliaControl.vue`.
   - Margins vary (`mb-6`, `my-2`, `mt-2`, `mt-3`, none), and conditional `v-if` mounts cause janky layout jumps when status messages appear or disappear.

## 2. Goals

- **Self-explanatory labels first:** Tighten and clarify setting labels across `src/shared/settings/metadata.ts` and settings tabs so the majority of settings need no always-visible subtext.
- **Accessible `(?)` help tooltips:** Move secondary explanations out of inline row body text and into a consistent, keyboard-accessible help trigger (`?` icon button + `UTooltip` / `UPopover`) beside the setting label, keeping descriptions crisp (≤1–2 short sentences, plain language, zero internal file/CLI jargon unless actionable).
- **Single settings alert/banner language:** Standardize severity, color, icon, spacing, copy tone, and smooth entrance/exit transitions across every error, warning, info banner, feature-off notice, and async test result in Settings.

## 3. Proposed Design

### 3.1 Label & Help-Tooltip Pattern (`SettingsSection.vue`, `useSettingsFields.ts`, `metadata.ts`)
- Introduce a reusable label-with-help pattern (via a thin `SettingsField` wrapper over `UFormField` or a shared `#label` slot helper in `SettingsSection.vue`):
  - **Default:** Label only (clean, scannable row).
  - **Optional `help` (from trimmed `metadata.ts` description):** Renders a quiet `i-tabler-help-circle` button immediately after the label using Nuxt UI `UTooltip` (hover + focus) or `UPopover` (when help includes links/actions), with proper `aria-label` and `aria-describedby`.
  - **Inline hint (rare exception):** Only when a control genuinely requires always-visible context (e.g. a format placeholder or irreversible warning) — opt-in, not default.
- Audit all 372 metadata entries and component-hardcoded descriptions across the 25 tabs:
  - Rename vague labels so they carry their own meaning.
  - Rewrite verbose descriptions into concise, user-facing prose (target ≤100 characters where possible; drop redundant disclosures like duplicated Antigravity auth copy in `ProviderBrandSettings.vue`).

### 3.2 Unified Settings Alert & Status Convention
Create a small, Nuxt-UI-backed `SettingsBanner.vue` (wrapping `UAlert`) plus a clear severity table:

| Case | Color | Icon | Placement & Transition |
|---|---|---|---|
| Feature disabled / off | `neutral` | `i-tabler-info-circle` | Section top, `mb-4`, smooth collapse/fade |
| Informational note / disclosure | `info` | `i-tabler-info-circle` | Compact 1–2 line copy, collapsible detail if legal/terms |
| Warning / prerequisite missing | `warning` | `i-tabler-alert-triangle` | Section top or field-adjacent, smooth collapse/fade |
| Load / runtime error | `error` | `i-tabler-alert-circle` | `role="alert"`, optional Retry action button |
| Connection test / action result | `success` / `error` | `i-tabler-check` / `i-tabler-alert-circle` | Fixed inline result slot near the trigger button so testing doesn't shift the form |
| Field validation error | `UFormField :error` | — | Always use `UFormField`'s built-in `:error` prop (replace custom `<p>` errors like `SecretInput.vue`) |

- Animate appearance/disappearance with a smooth grid-row (`0fr` ↔ `1fr`) + opacity transition (`motion-reduce` safe) so dynamically shown banners never snap or jank the page.

## 4. Rollout Plan (Phased)

1. **Primitives & convention:** Build the `SettingsField` / `(?)` help-tooltip pattern and animated `SettingsBanner.vue` (with tests and a11y checks).
2. **Alerts & status unification:** Migrate all 21 `UAlert`s and bare `<p>` errors/test strips across the 17+ settings files to `SettingsBanner` / `UFormField :error` with tightened copy.
3. **Copy & tooltip sweep:** Batch-audit and rewrite labels + descriptions across `src/shared/settings/metadata.ts` and the 25 tab components (grouped by General/Appearance/Layout, Chat/Agents/Familiar, Providers/Routing/Ollama, Tools/Kanban/Advanced).

## 5. Key Files

- `src/shared/settings/metadata.ts`
- `src/shared/settings/sections.ts`
- `src/renderer/src/composables/useSettingsFields.ts`
- `src/renderer/src/components/settings/SettingsSection.vue`
- `src/renderer/src/components/settings/ProviderBrandSettings.vue`
- `src/renderer/src/components/settings/` (25 tab components)

## 6. Acceptance Criteria

- Settings rows default to clean labels with an accessible, keyboard-focusable `(?)` tooltip for secondary context instead of verbose inline descriptions.
- Every settings tab uses consistent color, icon, spacing, and copy rules for feature-off, info, warning, error, validation, and connection-test states.
- Conditional banners animate smoothly without jarring layout jumps, and respect `prefers-reduced-motion`.
- All redundant / overly verbose AI copy across `metadata.ts` and settings components is tightened.
