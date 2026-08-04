---
taskId: 01KYTG8Z0K9VTPBRGF0RFMAD0K
title: 'Spec: what Agent Mode actually is'
status: in-review
priority: high
labels:
  - spec
  - design
  - layout
workstream: WS17
workstreamId: WS17-1
effort: high
order: 20
created: '2026-07-30T21:53:17.842Z'
updated: '2026-08-02T22:40:53.517Z'
---
**Agent:** _tbd_ (effort: high) · the rest of this workstream is unbuildable until the shape is decided.

**Goal:** A `[[spec-agent-mode]]` wiki doc that pins down what Agent Mode is, what it does to the layout, and what happens to chat state when the mode flips — with the open questions below answered, not deferred.

### Why a spec card first
Chat's privileged position is load-bearing in three separate places, and undoing it is not a refactor with an obvious right answer:
- `layout.ts:126-127` seeds `{ id: 'chat', component: 'chatPanel' }` as a fixed singleton.
- **Every layout preset** positions its panels via `position: { referencePanel: 'chat' }` — `:140`, `:171`, `:181`, `:215`, `:222`, `:240`, `:263`. Remove chat and every preset loses its anchor.
- `panelId === 'chat'` is special-cased to block operations at `:536` and `:638`.

The whole app layout is a tree hanging off one panel id. That is the thing this workstream removes, and the removal needs a plan.

### Questions the spec must answer
1. **Is Agent Mode a toggle or a layout preset?** A preset is far cheaper (presets already exist and are user-facing) but can't express "chat zone hidden" as a persistent mode. A toggle needs two saved layouts and a switch between them.
2. **What anchors the presets once chat isn't guaranteed?** Options: a synthetic anchor panel id, presets expressed as absolute grids rather than relative positions, or presets that degrade when their reference is absent. Pick one; it decides how much of `layout.ts` gets rewritten.
3. **Do the two layouts coexist?** Toggling to Agent Mode and back should return the chat-centric arrangement intact — meaning two persisted Dockview layouts, not one mutated in place. Note that layout persists to a single `localStorage` `STORAGE_KEY` (`layout.ts:209`) today.
4. **What is a chat panel's identity?** Chat panels must key on conversation id. Decide the panel id scheme (`chat:<convId>`) and what happens to the `'chat'` id that everything currently references.
5. **Where does the composer live with the chat zone hidden?** Each chat panel gets its own composer, or a single detached composer targets the focused chat. This is the single biggest UX decision in the workstream.
6. **What breaks?** Enumerate every consumer of the `'chat'` panel id across the renderer, including `resolvePosition` (`:51`), `applyAllConstraints` (`:108`), `cleanupEmptyEdgeGroups` (`:85`), the pop-out `PANEL_COMPONENTS` map, and the layout preset selector in the top header.
7. **Migration**: a user with a persisted layout from before this change must not open to a broken workspace.

### Deliverable
- `[[spec-agent-mode]]` in the wiki, with the answers, a panel-id scheme, and the sketch of a card breakdown.
- Update this workstream's remaining cards to match the spec's decisions — the sibling cards are provisional until then.

### Lifecycle / sign-off
Blocks every other WS17 card. Related to WS9 (Layout & Panels) — read any open WS9 layout-preset card before writing, since the presets are being reworked there too and this spec must not design against a version that is already being replaced. Branch `ws17/spec`. Push → in-review.
