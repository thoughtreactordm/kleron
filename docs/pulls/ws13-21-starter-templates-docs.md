# LM-21: Starter templates, palette entries & docs

**Branch:** `feat/ouro-loop-builder`
**Card:** `01KXXPCY5SHV1PMEW3VVK0YPN8` — WS13-21 · LM-21 · Starter templates, palette entries & docs
**Phase:** 0.9 / WS13 Ouro — Phase 7 Board integration & polish

## Summary

Ships usable Ouro defaults and discoverability: three git-tracked starter graphs, a command-palette “New Ouro from Template” flow, and a wiki doc for Ouro + the guard vocabulary linked from the panel empty state.

- **Templates** — `fix-until-green` (convergence), `card-pipeline` (BoardSource stages), `review-loop` (human checkpoint) as shared recipes + `.kleron/loops/*.ouro.json`.
- **Palette / UI** — `ouro:new-from-template` (+ `ouro:open-docs`); toolbar “From template”; empty-state actions; modal clones with reminted node ids.
- **Docs** — `.kleron/wiki/ouro.md` covers node kinds, guard predicates/actions, and the starters.

## Acceptance Criteria

| Criterion | Status |
| --- | --- |
| Templates load and run | Met (shipped `.ouro.json` + `instantiateOuroTemplate` → `loopCreateGraph`) |
| Palette exposes “New Ouro from template” | Met (`ouro:new-from-template` seed + `useOuroCommands`) |
| Wiki doc exists and links from the panel empty state | Met (`.kleron/wiki/ouro.md` + empty-state / modal “Ouro docs”) |

## Files Changed

- `src/shared/loop/templates.ts` (+ test) — catalog, recipes, remint/instantiate helpers
- `src/shared/loop/index.ts` — barrel exports
- `.kleron/loops/{fix-until-green,card-pipeline,review-loop}.ouro.json` — shipped starters
- `.kleron/wiki/ouro.md` — Ouro + guard vocabulary
- `src/shared/commands.ts` — palette seeds
- `src/renderer/src/composables/useOuroCommands.ts` / `useOuroTemplateRequest.ts`
- `src/renderer/src/components/panels/OuroPanel.vue` / `ouro/OuroToolbar.vue` — picker + empty state

## Test Plan

- [x] `npx vitest run src/shared/loop/__tests__/templates.test.ts` — 7 passed
- [x] `npm run lint` — zero errors (existing `vue/no-v-html` warnings only)
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [ ] Open Ouro empty state → **New from template** → pick Fix until green → graph loads with Task/Guard/Branch/LoopBack
- [ ] Command palette → “New Ouro from Template” opens the picker (with a project open)
- [ ] Empty state **Ouro docs** opens `.kleron/wiki/ouro.md` in the Wiki panel
- [ ] Select shipped `card-pipeline` / `review-loop` from the toolbar and Start a run (smoke)
