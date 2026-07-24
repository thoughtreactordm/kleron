# LM-15: Checkpoint & alarm UX (approve/reject, notify, alarm)

**Branch:** `feat/ouro-loop-builder`
**Card:** `01KXXPCS9E16QZG6NTD69QASY5` — WS13-20 · LM-15 · Checkpoint & alarm UX (approve/reject, notify, alarm)
**Phase:** 0.9 / WS13 Ouro — Phase 5 Live run UX (renderer)

## Summary

Adds the human side of Ouro gates: a paused-run prompt with approve / reject / edit-and-continue (via `loopDecide`), non-blocking notify toast/push delivery, and a blocking alarm modal with optional chirp — respecting Settings → Ouro notify/alarm prefs.

- **Gate prompt** — `OuroCheckpointPrompt` on the live overlay when paused at Human / Guard / alarm-Notify; shows verdict + reason and allowed decisions.
- **Notify** — Guard `notify` and NotifyNode toast/push fire Nuxt `useToast` and/or desktop `Notification` per `ouro.notify.*`.
- **Alarm** — Guard `alarm` / NotifyNode `alarm` open a non-dismissible-by-Esc modal (`OuroAlarmModal`) with Web Audio chirp when `ouro.alarm.playSound` is on; Acknowledge silences it so the checkpoint prompt can resume the run.
- **Commands** — Palette + bindable shortcuts: `ouro:checkpoint-approve` / `reject` / `alarm-dismiss`.

## Acceptance Criteria

| Criterion | Status |
| --- | --- |
| A paused gate shows an actionable prompt that resumes the run | Met (`OuroCheckpointPrompt` → `loopDecide` → `OuroRuntime.decide`) |
| `alarm` raises a prominent blocking alert | Met (`OuroAlarmModal` + optional chirp; settings-gated) |
| `notify` raises a non-blocking toast/push | Met (`useOuroCheckpoint` + `ouro.notify.channel`) |

## Files Changed

- `src/renderer/src/components/panels/ouro/checkpointUx.ts` (+ test) — pure gate / notify / delivery helpers
- `src/renderer/src/composables/useOuroCheckpoint.ts` — live subscription, decide, alarm/notify delivery
- `src/renderer/src/composables/useOuroCommands.ts` — palette actions
- `src/renderer/src/components/panels/ouro/OuroCheckpointPrompt.vue` / `OuroAlarmModal.vue`
- `src/renderer/src/components/panels/ouro/OuroRunOverlay.vue` / `OuroPanel.vue` — wire-up
- `src/renderer/src/App.vue` — capture-phase shortcut handlers + `useOuroCommands`
- `src/shared/commands.ts` / `shortcuts.ts` — Ouro category seeds + bindable shortcuts

## Test Plan

- [x] `npx vitest run src/renderer/src/components/panels/ouro/checkpointUx.test.ts` — 9 passed
- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [x] `npm run build` — electron-vite build succeeds
- [ ] Run a graph with a HumanNode → overlay shows Approve / Reject / Edit & continue → Approve resumes past the gate
- [ ] Guard with `onTrigger: notify` → toast (and/or desktop notification per Settings) without pausing
- [ ] Guard with `onTrigger: alarm` (or NotifyNode channel alarm) → blocking alarm modal + chirp → Acknowledge → decide from the checkpoint prompt
- [ ] Palette: "Ouro: Approve Checkpoint" while paused resumes; with no gate, shows "No Ouro checkpoint pending"
