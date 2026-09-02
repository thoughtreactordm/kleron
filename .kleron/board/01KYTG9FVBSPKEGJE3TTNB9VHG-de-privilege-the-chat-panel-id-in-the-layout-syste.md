---
taskId: 01KYTG9FVBSPKEGJE3TTNB9VHG
title: De-privilege the 'chat' panel id in the layout system
status: in-review
priority: high
labels:
  - renderer
  - layout
  - dockview
workstream: WS17
workstreamId: WS17-2
dependsOn:
  - 01KYTG8Z0K9VTPBRGF0RFMAD0K
effort: high
order: 0
created: '2026-07-30T21:53:35.082Z'
updated: '2026-09-02T20:49:22.086Z'
---
**Agent:** _tbd_ (effort: high) · foundation card: remove layout identity checks before exposing a second mode.

**Authority:** [[spec-agent-mode]]. This card depends on WS17-1 only. WS9-1 and WS9-7 are backlog and are **not** blockers — see the spec's §10 "Relationship to WS9".

**Goal:** The layout system expresses panel kind, layout role, and capabilities without assuming a runtime panel named `'chat'`. Chat Mode remains the only exposed mode in this card and behaves the same, but the mode-aware topology mechanism is defined and testable.

### Locked decisions
- Agent Mode is a mode, not a preset.
- Presets are deterministic declarative topologies with their own visible root; there is no synthetic/hidden anchor.
- Chat privilege belongs to the `chat-zone` layout role.
- Canonical future chat ids are `chat:<conversationId>`; bare `'chat'` is compatibility input only.
- Close/move/pin/pop-out are capability policy derived from mode + role, not static id checks.
- Agent Mode topologies are **derived** from Chat Mode topologies by one function, not hand-authored per preset.

### Scope
- Add the canonical panel-id parser used by metadata lookup, constraints, cleanup, pop-out routing, and multi-instance handling. It must recognize numeric instances and `chat:<conversationId>` without scattered regexes.
- Add `WorkspaceMode = 'chat' | 'agent'`, chat-zone role detection, and a single capability API (`closable`, `movable`, `pinnable`, `poppable`, `acceptsTabs`).
- Replace the literal-id policy in `stores/layout.ts`, `PanelHost.vue`, `PanelTab.vue`, `PanelActions.vue`, and `PanelTabAdd.vue`. The legacy center panel is protected because it occupies the chat-zone role, not because its id is `'chat'`.
- Replace `resolvePosition` (`layout.ts:51`) with the spec fallback: preferred non-protected slot group → active non-edge group → first non-edge group → unpositioned root. The ladder is the intended default, not a frozen algorithm; it must terminate in a valid placement with no protected group and no main grid.
- **Build topology against the preset set that exists at implementation time** — the four at HEAD (`layout.ts:274`) unless WS9-7 has landed. Write the *mechanism*, not the preset names. WS9-7 later reshapes topology data, not topology code.
- Implement `toAgentTopology()`: drop the `currentConversation` seed, promote the first secondary placement to root, re-anchor its dependents, leave edge groups untouched. Derived variants get a build-without-error assertion; screenshots are for Chat Mode presets plus the seeded Agent topology only.
- Keep `cleanupEmptyEdgeGroups` (`layout.ts:82`) topology-only and keep `applyAllConstraints` (`:105`) generic — both are already chat-free at HEAD. Only replace their metadata parsing and add edge-only/empty-grid coverage; do not invent chat rewrites they no longer need.
- Provide the live legacy-panel replacement helper used later by migration: add the canonical panel within the legacy panel's group, activate it, then remove the legacy view.
- Replace direct chat placement references in the editor/wiki/markdown/media/artifact composables with the layout placement API.
- Do **not** blind-purge the string `'chat'` — the component registry key `chatPanel`, panel-kind metadata key, palette input mode, settings section id, and context-source discriminator all stay. See spec §10.
- No mode toggle and no conversation-panel cutover in this card.

### Verify
- Chat Mode behavior is unchanged: protected zone, no foreign tab stacking, no close/drag/pin/pop-out.
- Every live Chat Mode preset matches its existing screenshot; every derived Agent topology builds without a chat panel.
- Ad-hoc panel opening works with a protected zone, without one, and with only edge groups.
- Pre-change serialized layouts still restore under compatibility mode.
- Parser/capability/topology unit tests plus `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Depends on WS17-1. Serialize against any branch touching `layout.ts`, preset commands, or Dockview policy — including WS9-7 if it lands in parallel. Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws17/deprivilege-chat-id`. Push → in-review.
