---
title: 'Spec: Chat Mode and Editor Mode'
created: '2026-08-02T22:36:56.914Z'
updated: '2026-09-02T22:00:00.000Z'
---
# Spec: Chat Mode and Editor Mode

> This workstream was originally titled Agent Mode. The shipped name of the second workspace is **Editor Mode** — a traditional open-panel IDE. Chat Mode remains the chat-first default. The wiki slug `spec-agent-mode` is unchanged.


> Editor Mode is a persistent workspace mode in which Kleron has no privileged chat zone. Conversations are ordinary, conversation-bound Dockview panels, while chat execution continues independently of whether any conversation panel is mounted.

**Status:** resolved for WS17. This document is the authority for WS17. It does not govern WS9 — where the two touch (preset topology), WS17 adapts to whatever preset set WS9 ships.

**Scope boundaries.** Three things were deliberately cut from this spec and belong to other cards:

- **Per-project layout persistence** — layouts are globally scoped today (`layout.ts:35`, a single `layout-state-v2` key). Editor Mode needs *two* layout keys, not *per-project* keys. Project scoping belongs to WS16-7 (project-switch lifecycle teardown); WS17 must not block on it.
- **The five WS9-7 preset names** — WS9-1 and WS9-7 are backlog. WS17 defines mode-aware topology as a mechanism and applies it to whatever presets exist at implementation time.
- **Hand-designed Editor Mode preset variants** — one seeded Editor Mode topology, then user rearrangement. See §3.

## 1. Decision summary

1. **Editor Mode is a mode toggle, not a layout preset.** Presets and modes are orthogonal: a preset arranges panels inside the current mode; the mode decides whether a protected chat zone exists.
2. **Presets use mode-specific declarative topology, not a synthetic anchor panel.** Each preset creates its first visible content panel and then builds a known tree from panels created by that same definition. No preset depends on a global runtime panel id.
3. **Chat Mode and Editor Mode have separate, mode-scoped Dockview snapshots.** A flip saves the outgoing snapshot and restores the incoming snapshot. It never mutates one layout into the other. Scoping stays global, as it is today; project scoping is WS16-7's.
4. **A chat panel id is `chat:<conversationId>`.** The bare runtime id `'chat'` is legacy input accepted only by migration. The metadata/component kind may still be named `chat`; a kind is not a panel identity.
5. **Every conversation panel owns its composer.** There is no detached global composer. A composer always targets the conversation rendered immediately above it.
6. **Chat state belongs to the conversation, not the mounted panel or global focus pointer.** Unmounting, closing, restoring, popping out, or flipping modes does not stop a turn or discard transcript, queue, permission, task, draft, selection, or composer context.
7. **The old single layout migrates into Chat Mode in place.** Kleron restores it once, replaces its legacy `'chat'` panel inside the same group with `chat:<conversationId>`, saves the v3 Chat Mode snapshot, and removes legacy keys only after the new snapshot succeeds.

## 2. Terms and boundaries

### Workspace mode

```ts
type WorkspaceMode = 'chat' | 'editor'
```

- **Chat Mode** is the default workspace. It has one protected center chat zone and the conversation launcher/sidebar. It preserves Kleron's current chat-first posture.
- **Editor Mode** has no protected chat zone and no persistent conversation sidebar. Conversation panels can be opened, moved, stacked, closed, edge-pinned, or popped out like other multi-instance panels.

The mode changes panel policy and chooses a persisted layout. It does not change the agent runtime, permission mode, model, effort, FAFO, or any conversation data.

### Layout preset

A preset is a named arrangement within the current mode. WS17 does not define the preset set — it consumes whichever set is live: the four at HEAD (Planning / Building / Debugging / Review, `layout.ts:274`) or WS9-7's five replacements, whichever has landed. Topology definitions must be written against the preset *mechanism*, not against specific preset names.

The preset selector stays a selector. Editor Mode gets a separate adjacent toggle and is never added as an extra preset.

### Chat zone

The chat zone is a **layout role**, not a panel id. In Chat Mode, one Dockview group is assigned `chat-zone` policy and contains one active `chat:<conversationId>` view. Its header is hidden, its occupant cannot be closed, moved, edge-pinned, or popped out, and non-chat panels cannot be stacked into it.

Selecting another conversation in the sidebar replaces the zone's mounted conversation view in the same group. It does not mutate or terminate the previous conversation. Additional conversation panels opened outside the zone are ordinary panels and are closeable.

Editor Mode has no group with the `chat-zone` role. Therefore no chat panel receives those privileges.

## 3. Mode and preset behavior

Presets keep one user vocabulary across both modes. But **Editor Mode variants are derived, not authored.** For every preset the Editor Mode arrangement is mechanically the Chat Mode arrangement with the chat zone removed and its secondary content promoted into the vacated center. That derivation is a single function, not N hand-maintained topologies:

```ts
function toEditorTopology(chat: PresetTopology): PresetTopology
// drop the currentConversation seed; promote the first secondary placement to root;
// re-anchor its dependents; leave edge groups untouched.
```

Worked example, using WS9-7's proposed `Designer` — left edge Explorer · Git · Agents, center chat zone, secondary split `Preview · Editor · Terminal | Insights`. Derivation drops the zone and promotes the split to root: left edge unchanged, center split `Preview · Editor · Terminal | Insights`. No second definition was written.

A preset earns a hand-authored Editor variant only when the derivation is visibly wrong in the GUI. Track those as follow-ups; do not pre-author them.

If an existing preset is chat-only in substance — WS9-7's `Minimal / Zen` derives to little more than a collapsed Explorer — it is omitted from the Editor Mode selector rather than shipped empty.

`Agentic` (should WS9-7 land) is a preset optimized for implementation work; `Editor Mode` is the absence of a privileged chat zone. They are not the same concept.

On the first switch to Editor Mode, with no Editor Mode snapshot, Kleron seeds **one** topology: the derivation of the most implementation-oriented available preset (`Agentic` after WS9-7; `Building` at HEAD). The user rearranges from there and the snapshot persists. On the first switch to Chat Mode, it builds the user's active Chat Mode preset.

Applying a preset may replace the visible panel arrangement, as it does today. It never deletes conversations or stops their work. A closed or omitted conversation remains recoverable from the launcher surfaces.

## 4. Preset construction without a chat anchor

WS17 chooses **mode-specific declarative topology**. It explicitly rejects a synthetic/hidden anchor panel: a fake Dockview panel would participate in sizing, focus, serialization, drop overlays, empty-group cleanup, and accessibility despite having no user content.

Each built-in preset is described as an ordered topology. The shape below is a **sketch, not a contract** — the binding requirement is the ordering rule underneath it, and the implementer should reshape the interface freely if Dockview disagrees:

```ts
interface PresetTopology {
  root: PanelSeed
  placements: PanelPlacement[]
  edgeGroups: EdgePlacement[]
}
```

The builder adds `root` without a position, then adds every placement relative only to an id introduced earlier in that topology. In Chat Mode, the root or a declared placement may be a semantic `currentConversation` seed resolved to `chat:<conversationId>`. In Editor Mode, all roots are ordinary visible panels. No definition references a panel from the layout being replaced.

Ad-hoc panel opening uses a different fallback path. The ladder below is the intended default, not a frozen algorithm — what matters is that it terminates in a valid placement with no protected group and no main grid:

1. reuse a non-protected group already serving the panel's preferred slot;
2. otherwise split from the active non-edge group;
3. otherwise split from the first non-edge group;
4. with no main-grid group, add without a position and let it become the root.

This fallback is allowed to degrade gracefully. Built-in presets are not: their complete topology is deterministic. Screenshot coverage is required for the **Chat Mode** presets plus the **seeded Editor Mode** topology. Derived Editor variants need a build-without-error assertion, not a screenshot each.

Custom presets are mode-scoped. They retain concrete `chat:<conversationId>` views; restore removes views for conversations that no longer exist and then applies the normal empty-workspace fallback. That stale-view pruning is what makes a custom preset survive being applied where its conversations are absent — and it is the same code path that will make custom presets safe once WS16-7 adds project scoping.

## 5. Conversation panel identity

### Canonical id

```ts
function chatPanelId(conversationId: string): string {
  return `chat:${conversationId}`
}
```

Conversation ids are generated before a new conversation panel is added. There is no anonymous `chat-2` panel whose identity changes after the first send, and no shared draft panel id. Starting a new chat creates a durable blank conversation first, then opens `chat:<conversationId>`.

Every chat panel carries its conversation in params for restore and pop-out:

```ts
{ conversationId }
```

`instanceId` is **not** stored: it is `chat:${conversationId}` by construction, and a stored copy can only ever disagree with the id it was derived from. The panel id is the single source of truth.

If a restored panel's `conversationId` param is missing or disagrees with its parsed id, restore **repairs it from the id** and logs. It does not drop the panel — losing a user's panel to a bad param is a worse outcome than the mismatch it was guarding against. A panel whose id does not parse at all, or whose conversation no longer exists, is pruned by the normal stale-view path.

### Parsing

The renderer gets one canonical parser instead of scattered suffix stripping:

```ts
type ParsedPanelId =
  | { kind: 'chat'; instanceId: string; conversationId: string }
  | { kind: PanelKind; instanceId: string }
```

`replace(/-\d+$/, '')` remains insufficient because `chat:<conversationId>` is not a numeric instance suffix. Panel metadata lookup, component lookup, close cleanup, constraints, pop-out routing, and tab titles all use the parser.

### Fate of `'chat'`

- `'chat'` remains a **panel kind/component registry key** where the code is describing a type.
- `'chatPanel'` remains the Dockview component name.
- `'chat'` is not created, focused, closed, moved, persisted, or used as a reference panel after migration.
- A bare runtime `'chat'` is recognized only by the v1/v2 migration path and is never written back.

## 6. Composer, sidebar, and focus

### Composer decision: per panel

Each `chat:<conversationId>` panel renders its own transcript, pending interactions, task/queue state, selectors, context strip, draft, and composer.

This is chosen over a detached composer because it gives the send target a physical and visible identity, works in pop-outs, permits simultaneous drafts, and cannot silently retarget when Dockview focus changes. At narrow widths the selector bar collapses into a compact overflow/popover; the composer itself remains usable at the chat panel's 320px minimum width.

### Sidebar decision

- Chat Mode: the protected chat-zone view renders the conversation sidebar. Selecting a conversation swaps/focuses the zone occupant. "Open in new panel" creates or focuses the canonical `chat:<conversationId>` outside the zone.
- Editor Mode: the persistent sidebar is hidden. Conversations are opened through the command palette conversation mode, AgentsPanel/run cards, View/Chat launcher, and conversation links. Each launcher focuses an existing canonical panel before creating one.

There may be at most one mounted panel for a conversation in a given layout. This prevents two composers from racing against the same queue and permission state. A conversation may appear in both saved mode snapshots because only one snapshot is mounted at a time.

A popped-out conversation still counts as that one mounted panel — the pop-out window *is* the panel, hosted elsewhere. Launching a conversation that is currently popped out focuses and raises its external window; it does not create a second docked copy. If the pop-out window has been closed, the conversation is no longer mounted and the launcher creates a docked panel normally.

### Focus model

Dockview's active panel is authoritative.

- Panel-local composer and permission actions always target that panel's `conversationId`.
- Global chat shortcuts act only when a chat panel is active. If a non-chat panel is active, commands that need a conversation open/focus the conversation launcher instead of silently targeting the last chat.
- `currentConversationId` becomes a last-focused/navigation pointer for compatibility. Panel rendering and mutation must not read a global focused projection when a conversation id is available.
- The active chat panel receives an explicit visible focus treatment. Tab status separately communicates idle, streaming, waiting for permission, and waiting for user input.

## 7. State behavior across a mode flip

A layout is a set of views. A conversation is runtime/domain state. Switching layouts may unmount every `ChatPanel`, but it must not tear down the conversation.

| State | Owner | Flip/close behavior |
|---|---|---|
| Transcript, title, timestamps | conversation persistence | unchanged |
| CLI session, terminal owner, streaming turn | conversation runtime/main process | continues |
| Pending permission/questions | conversation id | remains pending; global chrome signals it when no view is open |
| Task checklist and queued messages | conversation id | unchanged |
| Agent, effort, permission mode, FAFO | conversation id | unchanged; WS16 per-chat selection is a prerequisite |
| Composer draft and prompt history cursor | conversation id | retained across unmount/remount |
| Pinned context cards and staged attachments/GIF | conversation id | retained and shown only in that conversation's composer |
| Panel position, size, group, active tab | workspace mode snapshot | restored only for that mode |
| Sidebar open/width and last zone conversation | Chat Mode view state | restored with Chat Mode only |

Closing a conversation panel closes only the view. It never ends a turn or deletes the conversation. Deleting a conversation is a separate explicit action; it closes that conversation's mounted view and causes stale saved views to be pruned on their next restore.

Before a mode flip, any popped-out panels are docked back into the outgoing layout so the snapshot cannot lose them. External window bounds are not promised across a mode switch. After that normalization:

1. reject/defer the flip while a Dockview drag transaction is active;
2. persist the outgoing mode snapshot;
3. close the outgoing Dockview tree;
4. restore or seed the incoming mode snapshot;
5. apply mode capability policy and constraints;
6. focus the restored active panel, or the incoming mode's root.

No chat-store reset, stream end, permission cancellation, or conversation switch occurs in this sequence.

## 8. Persistence and settings

Layouts are scoped **by mode only**, matching today's global scoping:

```text
layout-state-v3:chat
layout-state-v3:editor
layout-mode-v1
```

**Layouts are not project-scoped today** — `layout.ts:35` is a single global `layout-state-v2` key — and WS17 does not change that. Splitting one global key into two global keys is the whole persistence change this feature needs. Per-project layouts are a separate feature with their own migration, canonical-project-key encoding, and teardown surface; they belong to WS16-7 (project-switch lifecycle teardown), which already owns that problem.

What WS17 owes WS16-7 is that the split does not make project scoping harder later: **all reads and writes of these keys go through one storage module** that takes the mode as a parameter. Adding a project key to that module is then a one-place change instead of a hunt.

Current mode is workspace state, not a per-session preference. The settings schema adds `layout.defaultMode: 'chat' | 'editor'`, surfaced in Layout settings and settings search, used only when no mode is stored. The top-header toggle, command palette command, and shortcut update the stored current mode.

Active preset and custom presets become mode-aware. The current single global `layout.activePreset` (`layout.ts:37`, `:274`) cannot describe two saved workspaces; implementation replaces it with mode-scoped state, preserving the existing global value as the Chat Mode seed during migration.

Persistence writes are debounced during layout changes but synchronous in the flip transaction. A failed outgoing save cancels the flip and leaves the current layout mounted.

## 9. Migration

Migration is one-way, idempotent, and loss-averse.

1. If a v3 mode snapshot exists, use it and do not inspect legacy keys.
2. Otherwise read `layout-state-v2`, falling back to `layout-state-v1`.
3. Hydrate conversations first. Reuse the current/most-recent conversation; if none exists, create one durable blank conversation.
4. Restore the legacy Dockview JSON using the compatibility component registry.
5. Locate the bare `'chat'` panel. Add `chat:<conversationId>` **within the same group**, make it active, then remove `'chat'`. This preserves split sizes and neighboring groups without editing Dockview's private serialized tree.
6. Apply Chat Mode policy, validate all registered panel kinds, and save the v3 Chat Mode snapshot.
7. Record Chat Mode as the current mode. Leave Editor Mode absent so its first entry seeds its topology (§3).
8. Delete legacy keys only after the v3 write succeeds. If restore or validation fails, keep the legacy value for diagnosis and build the default Chat Mode preset rather than opening a broken workspace.

Legacy custom presets containing `'chat'` pass through the same live restore-and-replace path the first time they are applied, then save into Chat Mode scope. Layouts referencing retired panel types continue to fall back rather than rendering broken tiles.

## 10. Renderer impact audit

### Runtime id and chat-zone assumptions that must change

- `src/renderer/src/stores/layout.ts`
  - `lockChatGroup`, `resolvePosition`, every preset reference, `pinToEdge`, and `popOutPanel` encode the bare id.
  - `togglePanel`, `ensurePanel`, `focusPanel`, `addInstancePanel`, constraints, dock-back, persistence, and unknown-panel validation need canonical panel-id parsing and mode policy.
- `src/renderer/src/components/layout/PanelHost.vue`
  - restore locking, drag/pop-out guards, overlay rejection, foreign-panel ejection, and chat re-add are all bare-id policy.
  - the unconditional re-add safety net must become "ensure a chat-zone occupant in Chat Mode" and disappear in Editor Mode.
- `src/renderer/src/components/layout/PanelTab.vue`
  - close/pin/pop-out availability uses `panelId === 'chat'`; replace it with capabilities for the panel's current layout role.
- `src/renderer/src/components/layout/PanelActions.vue` and `PanelTabAdd.vue`
  - chat-group detection and add-button suppression must query the `chat-zone` role.
- `src/renderer/src/components/TopMenu.vue`
  - `view:chat` cannot toggle a nonexistent singleton. It becomes a conversation launcher/focus action. The preset selector gains the adjacent mode toggle.
- `src/renderer/src/components/agents/AgentRunCard.vue`
  - focus by `chat:<conversationId>`; create that panel when the conversation is not mounted.
- `src/renderer/src/components/onboarding/FeatureTour.vue`
  - target a layout role/data attribute rather than panel id `'chat'`, and skip/adapt the step in Editor Mode.
- `src/renderer/src/composables/useEditorPanel.ts`, `useWikiPanel.ts`, `useMarkdownPanel.ts`, and `useMediaPanel.ts`
  - replace direct `referencePanel: 'chat'` placement with the layout fallback API.
- `src/renderer/src/composables/useArtifactPanel.ts`
  - replace `referenceId: 'chat'` with the active/reference placement API.
- `src/renderer/src/components/chat/ChatSidebar.vue`
  - stop creating numbered `chat-2` instances; create/focus canonical conversation panel ids.
- `src/renderer/src/components/panels/ChatPanel.vue` and `panels/chat/Chat.vue`
  - remove primary-vs-spawned behavior. Every non-welcome panel is bound to a conversation and receives mode/zone-role chrome.
- `src/renderer/src/stores/chat.ts`
  - replace the spawned-panel registry with canonical conversation↔panel lookup and expose per-conversation accessors for every mutable UI surface.
- `src/renderer/src/components/layout/PopoutShell.vue`
  - keep `PANEL_COMPONENTS.chat`, but replace numeric-suffix base-id parsing and validate conversation params on mount/dock-back.
- `src/shared/panels.ts`
  - keep chat as a component kind, remove static singleton/closeable policy as the authority, and route capability decisions through current mode + layout role.

### Preset, command, shortcut, and settings surfaces that must change

- `src/renderer/src/components/TopMenu.vue`
- `src/renderer/src/composables/usePanelCommands.ts`
- `src/renderer/src/App.vue`
- `src/shared/commands.ts`
- `src/shared/shortcuts.ts`
- `src/shared/settings/types.ts`, `defaults.ts`, `metadata.ts`, and schema exports
- `src/renderer/src/components/settings/SettingsLayout.vue`
- `src/renderer/src/composables/useSettingsSearch.ts`

**Relationship to WS9.** WS9-1 (edge-group serialization) and WS9-7 (five replacement presets) are both in **backlog**. WS17 does not block on either:

- **WS9-1** is a pre-existing bug — saved presets already drop edge groups today. Mode snapshots inherit that bug; they do not create it. Ship WS17 against it and note it, rather than promoting a backlog card onto the critical path. If WS9-1 lands first, WS17 gets the fix for free.
- **WS9-7** changes preset *names and contents*. WS17 changes how presets are *built*. Write the topology mechanism against the preset set that exists when WS17-2 starts; WS9-7 then reshapes topology data, not topology code. If both are in flight, serialize on `layout.ts` — but neither blocks the other's start.

WS17 and WS9 must still serialize changes to `layout.ts` and preset command surfaces.

### Current card assumptions already obsolete at HEAD

- `cleanupEmptyEdgeGroups` no longer references chat and should stay topology-only. Add coverage for an edge-only/empty main grid, but do not rewrite it merely to satisfy an old line reference.
- `applyAllConstraints` already iterates panels generically. Its metadata lookup still needs the canonical id parser, but it has no chat-group algorithm to remove.
- Pop-out already carries params through `popoutCreate`; the remaining issue is canonical chat-id parsing and mode capability policy.

### Legitimate type/name uses that do not need removal

- Dockview component registry key `chatPanel`
- panel-kind metadata key `chat`
- command-palette input mode `'chat'`
- settings section/group id `'chat'`
- context/kickoff source discriminator `'chat'`

"No bare chat runtime id" must not turn into a blind string purge.

## 11. Required implementation sequence

Only one hard prerequisite exists outside WS17, and it is **WS16-6**.

1. **WS17-2 — layout policy and topology foundation:** canonical panel-id parser, layout roles/capabilities, mode-aware preset topology + the Editor derivation function, neutral behavior in Chat Mode, and the legacy live-migration helper. Built against the live preset set.
2. **WS16-6 — per-chat selection isolation** _(hard prerequisite for WS17-3)_: agent/effort/FAFO move into conversation state before multiple canonical chat panels become authoritative. Today they are module-level refs shared by every conversation, so two chat panels would render each other's selections by construction.
3. **WS17-3 — conversations as canonical panels:** `chat:<conversationId>`, create-before-open, per-conversation rendering/mutation APIs, one-panel-per-conversation rule (including the pop-out case), sidebar launcher behavior, pop-out routing, and close-without-stop behavior. Include composer draft/context-card isolation; these are required correctness, not chrome.
4. **WS17-4 — mode toggle and dual persistence:** transactional flip, mode-scoped storage behind one storage module, settings/palette/shortcut/header surfaces, v1/v2 migration, first-entry seed, and popped-out-panel normalization.
5. **WS17-5 — Editor Mode chrome:** visible focus, narrow composer controls, tab run/wait states, global attention indicator, and density integration.

WS9-1 and WS9-7 are **not** in this sequence — see §10. WS16-7 (project-switch teardown) is a **follow-on**, not a blocker: it adds project scoping on top of the storage module WS17-4 introduces.

WS17-5 may polish the composer but may not decide where it lives; that decision is locked here and the functional per-panel composer lands with WS17-3.

## 12. Acceptance contract for the workstream

- No renderer operation uses bare `'chat'` as a runtime panel id outside migration tests/compatibility code.
- Every built-in preset builds deterministically in Chat Mode and derives to a valid Editor Mode topology without error.
- Chat Mode always restores its protected zone exactly as left; Editor Mode restores exactly as left and is valid with zero chat panels.
- Opening an existing conversation focuses its one canonical panel; starting a new one creates the conversation before the panel.
- Two conversations can stream and wait for permissions independently. Every composer, selector, permission action, queued message, context card, and draft targets the panel's conversation.
- Closing a streaming panel or flipping modes leaves the turn running; reopening shows intact output.
- A pre-WS17 saved layout migrates without losing its group geometry. Failure falls back visibly and does not destroy the legacy payload.
- Every read/write of a layout snapshot goes through one storage module that takes mode as a parameter, so WS16-7 can add a project key in one place.
- Chat panels pop out/dock back with conversation params intact in Editor Mode; the protected Chat Mode zone cannot pop out.
- Toggle, palette command, shortcut, Layout settings, settings search, and onboarding behavior ship with the feature.
- `npm run lint`, `npm run typecheck`, layout/store tests, and GUI verification of both modes pass before review.
