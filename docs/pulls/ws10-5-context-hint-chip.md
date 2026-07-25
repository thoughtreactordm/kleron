# Pinning suffices as a prompt (hybrid hint chip)

**Branch:** `0.9/ws10-5-context-hint-chip`
**Card:** `01KV8HM27WT4TWNWBMWTHP63FD` — WS10-5 · Pinning suffices as a prompt (hybrid hint chip)
**Phase:** 0.9 / WS10 — Chat UX polish

## Summary

Pinned context cards now carry a per-type inferred intent shown as a subtle editable hint under each chip. Defaults stay silent on send (encoded only in the serialized context block); customized hints are prepended to the agent prompt so users needn’t type “work this card”.

- **`CARD_INTENT_DEFAULTS`** covers every `ContextCardType` (card→work, file/code/diff→review, terminal/element→fix, image→analyze, pasted/insight/professor/widget→reference).
- **Editable hint chip** on `ContextCardChip` — click to edit, clear to omit intent.
- **`formatCard`** includes `Intent: …` in the agent-facing context block.
- **`composeQueued`** prepends only non-default custom hints via `customHintPrefix()`.
- **Pin-only send** — empty composer submit is allowed when cards are pinned (`UChatPrompt`’s empty-input no-op is bypassed via `type="button"` + Enter handler).
- **Kanban transcript preview** — pinned board cards snapshot a compact card part onto the user bubble (title, status, priority, labels, excerpt).

## Files Changed

- `src/shared/contextCards.ts` — `hint?` on `ContextCard`; `CARD_INTENT_DEFAULTS` + resolve helpers.
- `src/renderer/src/stores/contextCards.ts` — default on `add`, `setHint`, intent in `formatCard`, `customHintPrefix`.
- `src/renderer/src/components/chat/ContextCardChip.vue` — inline editable hint UI.
- `src/renderer/src/components/chat/ContextCardStrip.vue` — `@update-hint` → `store.setHint`.
- `src/renderer/src/components/panels/chat/Chat.vue` — prepend custom hints at compose time.
- `src/renderer/src/stores/__tests__/contextCards.hint.test.ts` — defaults / serialize / custom prefix.
- `src/renderer/src/stores/__tests__/contextCards.serialize.test.ts` — intent line expectations.

## Acceptance Criteria

- **Pinned card shows subtle per-type hint chip:** Met in `ContextCardChip.vue`.
- **Editable inline; clear omits intent:** Met via edit/clear + empty-string omit path.
- **Send prepends non-default hints only:** Met via `customHintPrefix()` in `composeQueued`.
- **Intent included in formatted context block:** Met in `formatCard` / `withIntent`.
- **Empty prompt + pins can submit:** Met — `canSubmit` / pin-only Enter path / button `type="button"`.
- **Lint + typecheck:** Met.

## Test Plan

- [x] `npm run lint` — zero errors; six existing `vue/no-v-html` warnings remain
- [x] `npm run typecheck` — Node and renderer typechecks pass
- [x] `npx vitest run` contextCards hint + serialize suites — 11/11 pass
- [ ] Manual: pin a kanban card → chip shows “work this card”; Send enabled with empty input; send delivers context + intent
- [ ] Manual: Enter with empty input + pins submits (does not insert a newline)
- [ ] Manual: edit hint to a custom phrase → send prepends that phrase; default-looking chips do not prepend
- [ ] Manual: clear hint (×) → no `Intent:` line in serialized context
