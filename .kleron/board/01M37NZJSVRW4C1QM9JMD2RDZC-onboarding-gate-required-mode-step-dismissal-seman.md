---
taskId: 01M37NZJSVRW4C1QM9JMD2RDZC
title: >-
  Onboarding gate: required mode step, dismissal semantics, welcome CTA,
  project/settings blocks
status: in-review
priority: high
labels:
  - experience-modes
  - onboarding
  - ui
workstream: WS24
workstreamId: WS24-5
dependsOn:
  - 01M37NY917H47P08CM6HTA4F7F
  - 01M37NYMQ61EXPDW0ZKSRNB4B3
  - 01M37NZ7MKWM7PSBDP617AJHYX
effort: medium
order: 4
created: '2026-09-23T17:45:56.793Z'
updated: '2026-09-29T17:08:32.846Z'
---

**Goal:** Picking a mode becomes the first, required onboarding step and a hard gate on the renderer. Until a mode is picked, only the welcome-page chat works. Spec: [[spec-experience-modes]] § 4.5.

### Scope

- **`steps/ExperienceModeStep.vue`**, the first step in `OnboardingWizard.vue`'s `steps` array. It replaces the scaffold `welcome` step or folds its copy into this step's header.
  - Three selectable cards (Lite / Nimble / Advanced), each with an icon, a one-line pitch, and the panels and features it includes (from the spec's tier table).
  - A note that anything can be turned back on later in Settings.
  - Look up `URadioGroup` (card variant) / `UCard` in the Nuxt UI MCP first. Use semantic utilities and `type-*` classes, no `<style scoped>` ([[nuxt-ui-no-scoped-css]]).
  - Not skippable. `onboarding.isStepValid('mode')` requires a selection, held as `pendingMode` in the onboarding store (mirroring `pendingDefaultModel`).
  - Write `experience.mode` **when the step is advanced**, not at Finish, so the gate lifts even if later steps are dismissed.
- **Dismissal semantics** (`onOpenChange` / `finish`):
  - Closing without a mode must **not** set `onboarding.completed`, and the wizard reopens next launch.
  - Closing after a mode is set keeps today's behavior (counts as complete).
- **Gate while `experience.mode === 'unset'`:**
  - `appStore.openProject` (`src/renderer/src/stores/app.ts`) reopens the wizard instead of opening the project. Also cover recent projects, File menu, drag-drop, and `startup.reopenLastProject`.
  - Settings: `openSettingsSection` (`usePanelCommands.ts`), the settings slideover, and the settings panel all route to the wizard.
  - `Welcome.vue`: a persistent "Choose your experience mode" CTA (e.g. `UAlert` with an action) above the chat that opens the wizard.
- Copy for the three modes lives in one shared place (e.g. `modes.ts` labels/descriptions), so the step, the settings section (WS24-6), and the agent steer (WS24-4) all read the same text.

### Verify

- Fresh profile (empty settings.json):
  - The wizard opens on the mode step, and Next is disabled until a mode is chosen.
  - Dismissing it → the welcome chat works; opening a project or Settings reopens the wizard; the CTA is visible.
  - Relaunch → the wizard opens again.
  - Choose Lite → the gate lifts, and the Lite panel set applies.
- An existing profile with `onboarding.completed: true` is unaffected.
- Verify in the live app with screenshots. `npm run lint && npm run typecheck` green.

### Lifecycle / sign-off

Push → in-review. Needs human GUI verification.
