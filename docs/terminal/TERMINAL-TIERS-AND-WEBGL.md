# Terminal Tiers & WebGL Rendering

**Status:** Draft — not prioritized for current milestone
**Target:** M2 or later
**Last updated:** 2026-04-29

## Motivation

AllUrBase spawns terminals for multiple purposes: interactive user shells, agent-spawned build/dev-server processes, and fire-and-forget background commands. Today all terminals create a full xterm.js `Terminal` instance with DOM rendering, regardless of whether anyone is looking at them. This wastes memory and DOM resources, and blocks the path to GPU-accelerated rendering (WebGL contexts are limited to ~16 per Electron process).

This plan introduces a **terminal tier system** that matches resource allocation to actual usage, and adds **WebGL rendering** for the terminal the user is actively viewing.

## Terminal Tiers

### Interactive

- **Who:** User-spawned terminals, Preview panel terminal
- **xterm.js instance:** Always created
- **WebGL:** Attached when the tab is focused, disposed on blur
- **Visible in Terminal Panel:** Yes — primary tabs
- **PTY:** Full PTY via node-pty

### Supervised ("Void")

- **Who:** Agent-spawned terminals the user might want to inspect (e.g., agent build commands, dev servers started by agents)
- **xterm.js instance:** Lazy — created only when the user first views the tab
- **WebGL:** Attached when focused, disposed on blur
- **Visible in Terminal Panel:** Shown in a collapsible "Void" section below primary tabs, not as first-class tabs
- **PTY:** Full PTY via node-pty (so the user can interact if they choose to)

### Headless

- **Who:** Fire-and-forget agent commands, background tasks where only the exit code and output matter
- **xterm.js instance:** Never created
- **WebGL:** Never
- **Visible in Terminal Panel:** Never — output surfaced through Timeline Panel only
- **Backing:** Ring buffer (configurable, default ~256 KB) that accumulates raw output including ANSI sequences
- **Process:** `child_process.spawn()` (no PTY needed)
- **On-demand viewing:** "View output" from Timeline hydrates a temporary xterm.js instance and replays the ring buffer, or renders as a code block in MarkdownPanel

## WebGL Rendering

### Approach: Lazy single-context

Only the currently focused terminal tab holds a WebGL context. This keeps the active context count at exactly 1, eliminating context-limit and context-loss concerns.

```
tab gains focus   → const addon = new WebglAddon(); term.loadAddon(addon)
tab loses focus   → addon.dispose()
tab destroyed     → term.dispose()
```

### Fallback

Wrap `loadAddon` in a try/catch. On failure (no GPU, VM, driver issue), fall back to canvas or DOM renderer silently.

Handle `onContextLoss` by disposing the addon — next focus event will re-create it.

### Setting

```
terminal.renderer: 'webgl' | 'canvas' | 'dom'   (default: 'webgl')
```

User can override in Settings. The setting controls what renderer is attempted on focus; fallback chain is always webgl → canvas → dom.

## Ring Buffer (Headless Tier)

A simple circular buffer holding raw bytes from the child process stdout/stderr streams.

- **Capacity:** Configurable, default 256 KB
- **Storage:** Single `Uint8Array` with head/tail pointers (no allocations after init)
- **Thread safety:** Not needed — Node.js is single-threaded for I/O callbacks
- **ANSI preservation:** Raw bytes are stored as-is, including escape sequences. Replay through xterm.js at view time restores formatting
- **Advantages over xterm.js scrollback for background capture:**
  - No parser state or cell metadata overhead
  - No memory fragmentation from the cell grid
  - No renderer interactions
  - Deterministic, bounded memory usage

### Viewing headless output

Two options for when the user wants to see headless terminal output:

1. **Hydrate into xterm.js** — Create a temporary `Terminal`, write the buffer contents into it, attach WebGL. Full ANSI fidelity. Dispose on close.
2. **Plain text in MarkdownPanel** — Strip ANSI codes (or use a lightweight ANSI-to-HTML converter), display in a code block. Simpler, sufficient for build logs.

Option 1 is the default; option 2 is a fallback or user preference.

## The Void (Supervised Tier UX)

The "Void" is a collapsible section in the Terminal Panel that houses supervised-tier terminals.

### Behavior

- Collapsed by default — shows a count badge ("Void (3)")
- Expanding reveals a list of supervised terminal names with status indicators (running / exited / errored)
- Clicking a supervised terminal lazy-creates the xterm.js instance, replays the output buffer, and attaches WebGL
- Collapsing or switching away disposes WebGL; the xterm.js instance can optionally be kept alive or disposed based on memory pressure
- Supervised terminals that exit with a non-zero code surface a notification or badge to draw attention

### Promotion

A supervised terminal can be "promoted" to interactive tier (dragged out of the Void into the primary tab bar) if the user wants persistent visibility.

## Impact on Existing Architecture

### Type changes (`src/shared/terminal.ts`)

Add `tier: 'interactive' | 'supervised' | 'headless'` to `TerminalTab` (or equivalent type). The existing `headless` boolean on `terminal:spawn` maps to the headless tier; the new `supervised` value is the addition.

### Terminal store

- Route new terminals into separate collections by tier
- Interactive terminals: current behavior (immediate xterm.js creation, shown in tab bar)
- Supervised terminals: stored in a separate list, xterm.js deferred
- Headless terminals: stored with ring buffer reference only, no xterm.js

### TerminalTab.vue

- Add WebGL addon lifecycle on focus/blur events
- No change to core rendering logic — WebGL is transparent to the rest of xterm.js

### TerminalPanel.vue

- Add the Void collapsible section below the primary tab bar
- Void shows supervised terminals with lazy hydration on click

### Timeline Panel

- Add "View output" action for headless terminals
- Opens hydrated xterm.js view or MarkdownPanel code block

### Preview Panel

- No changes — Preview terminals remain interactive tier
- Build errors continue to surface in real-time

### Settings

- Add `terminal.renderer` setting (schema.ts + Settings.vue)
- Default: `webgl`

## Implementation Phases

### Phase 1: WebGL addon (smallest useful change)

1. Install `@xterm/addon-webgl`
2. Attach/detach on tab focus/blur in TerminalTab.vue
3. Add `terminal.renderer` setting
4. Add context-loss and fallback handling

### Phase 2: Terminal tiers (data model)

1. Add tier field to terminal types
2. Update terminal store to manage tiers
3. Update `terminal:spawn` IPC to accept tier parameter
4. Default user-spawned to interactive, agent-spawned to supervised

### Phase 3: Ring buffer (headless optimization)

1. Implement `RingBuffer` class
2. Wire headless terminals to use ring buffer instead of xterm.js
3. Implement buffer replay / hydration for on-demand viewing

### Phase 4: The Void (UX)

1. Add Void collapsible section to TerminalPanel
2. Lazy xterm.js creation for supervised terminals
3. Promotion gesture (Void → primary tabs)
4. Non-zero exit code notifications

### Phase 5: Timeline integration

1. "View output" action on Timeline entries linked to headless terminals
2. Hydrated view or plain-text rendering

## Open Questions

- Should the Void be a section within TerminalPanel, or its own dockable panel?
- Should supervised terminals auto-promote to interactive on non-zero exit (to surface errors)?
- What's the right ring buffer default size? 256 KB covers most build output, but long CI-style runs may need more.
- Should there be a global "max headless terminals" limit with oldest-first eviction?
