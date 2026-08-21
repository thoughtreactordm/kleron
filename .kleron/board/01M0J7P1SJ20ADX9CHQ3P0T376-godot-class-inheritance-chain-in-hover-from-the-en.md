---
taskId: 01M0J7P1SJ20ADX9CHQ3P0T376
title: 'Godot: class inheritance chain in hover, from the engine type graph'
status: in-review
priority: low
labels:
  - editor
  - main
  - renderer
  - codemirror
  - lsp
  - godot
workstream: WS15
workstreamId: WS15-20
dependsOn:
  - 01KYMQYV2H3C4NVBAFT0DPFE59
effort: medium
order: 2
created: '2026-08-21T13:20:37.681Z'
updated: '2026-08-21T13:44:15.068Z'
---
**Agent:** _tbd_ (effort: medium) · the data already arrives at startup and we throw it away.

**Goal:** Hovering an engine type in a `.gd` file shows its ancestry the way Godot's own script editor does — `Sprite2D → Node2D → CanvasItem → Node → Object` — instead of stopping at the one `extends` the hover payload happens to carry.

### What is already verified (measured against Godot 4.7, do not re-derive)

- `textDocument/hover` gives inheritance **only for native classes**, and only one level: the `detail` line reads `<Native> class RefCounted extends Object`. A *user* class returns bare `class MatchState` — no `extends` at all, even though the script says `extends RefCounted`.
- The full graph arrives separately. Immediately after `initialize`, Godot pushes a **custom `gdscript/capabilities` notification** whose `native_classes` array is `[{ name, inherits }, …]` for every engine class:
  - **1,395 entries, ~80 KB, sent once per session.**
  - Walking `inherits` reproduces Godot's own chain exactly — confirmed for `Sprite2D → Node2D → CanvasItem → Node → Object`.
- `LanguageServerSession` currently drops it: unknown notifications fall through to `callbacks.onNotification`, and `handleSessionNotification` (`LanguageServerService.ts`) returns early for anything that is not `tsserver/request`. So it costs a parse and nothing else today.

### Scope

- **A seam, not a special case.** WS15-17 fixed every Godot-specific line into two places (the catalog entry + `codemirror/languages/gdscript.ts`). This card needs a third, so decide the seam deliberately rather than sprinkling `if (serverId === 'godot')`:
  - Preferred: a generic *server-supplied type graph* — main accepts `{ name, inherits }` pairs from a server-specific adapter, stores them per session, and exposes `ancestorsOf(typeName)` over IPC. The Godot adapter (one function that recognises `gdscript/capabilities`) is the only Godot-aware part.
  - The graph is per-session state, so it must be dropped on dispose and re-seeded on reconnect — a Godot restart invalidates it.
- **Do not ship 80 KB to the renderer on every hover.** Resolve the chain in main and return the already-walked ancestry, or cache the map renderer-side once per session. Measure before choosing.
- **Render it in the hover.** `presentHover` (`codemirror/lsp/hoverPresentation.ts`) already splits signature / body / origin; the chain is a fourth region, or an annotation on the signature. Keep it out of the prose — it is structure, not documentation. Style it as the quiet breadcrumb Godot uses, not a sentence.
- **Cycle and depth guards.** Walking `inherits` is a `while` loop over server-supplied data; a malformed or self-referential entry must not hang the renderer.
- **User classes.** Godot does not report their base over LSP. Either resolve `extends X` from the script's own first line (the parser in `languages/gdscript.ts` already tokenises it) and then continue up the native graph from `X`, or explicitly scope this card to engine types and say so. Decide, do not leave it ambiguous.

### Out of scope

- `gdscript/nativeSymbol`, Godot's other custom request (full engine docs on demand). Worth a look while in here, but a separate decision.
- Any non-Godot server. Nothing else in the registry sends a type graph, so the seam stays single-consumer until one does.

### Verify

- Hover `Sprite2D` / `CharacterBody2D` in a real project with the editor open → full chain, matching what Godot's own doc panel shows for the same type.
- Hover a user class → either its resolved chain or, per the decision above, no chain and no empty region.
- Kill Godot mid-session and relaunch → chain still correct (graph re-seeded, not stale, not doubled).
- A hover with no known type renders exactly as it does today — no blank breadcrumb, no layout shift.
- Renderer memory: the map is not retained per tab, and not re-sent per hover.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off

Depends on WS15-17 (the catalog entry and the hover presentation split both land there). Verify in the GUI from the main checkout with a real Godot project ([[runs-app-from-main-checkout]]). Branch `ws15/godot-inheritance-chain`. Push → in-review. Context: [[spec-codemirror-editor]].
