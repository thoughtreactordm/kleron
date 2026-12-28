---
title: Early 0.30.0 Tweaks and Polish
created: '2026-12-17T20:53:37.026Z'
updated: '2026-12-17T21:58:00.000Z'
---
**Status:** Cut to Board (`WS64`–`WS67`) · **0.30.0 Public Beta** · 2026-12-17 · Specs: [[spec-0-30-0-qol-and-fixes]] (WS64), [[spec-fresh-threaded-chats]] (WS65), [[spec-browser-panel]] (WS66), [[spec-themes-2]] (WS67) · Adjacent 0.30.0 Streams: [[spec-chat-compaction]] (WS62), [[spec-codex-app-server]] (WS61), [[spec-familiar-polish-2]] (WS60), WS63 (Site 0.30.0)

---

# Early 0.30.0 Tweaks and Polish

0.30.0 is Kleron's **first public beta build** — bringing together the larger planned workstreams with flagship tooling upgrades, tighter agent ergonomics, and the last QoL touches users of all types expect.

All items from the initial brainstorm have been walked through, locked, and sliced into **four dedicated workstream specs** below.

---

## Workstream Map

| Stream | Spec | Integration | Cards | Focus |
|---|---|---|---|---|
| **WS64 — 0.30.0 QoL, Bug Fixes & Agent Self-Awareness** | [[spec-0-30-0-qol-and-fixes]] | `ws64/integration` | `WS64-1`–`WS64-5` | Beta bug fixes, middle-click panel ergonomics, Kanban workstream drill-down, bounded Settings controls, Chat↔Editor mode-switch toggles, metadata-backed agent settings/help tools, unified provider checklists |
| **WS65 — Fresh Mode Upgrades & Threaded Chats** | [[spec-fresh-threaded-chats]] | `ws65/integration` | `WS65-1`–`WS65-3` | Continuous Fresh stream of collapsible Q&A bursts, direct promote + WS62 handoff spin-off, spin-off from individual chat elements, group-scoped agent peek tool |
| **WS66 — Browser Panel (Preview 2.0 & Docked Insights)** | [[spec-browser-panel]] | `ws66/integration` | `WS66-1`–`WS66-5` | Rebrand Preview → Browser, mutually exclusive docked/undockable Insights, throttled in-panel tabs, mobile/DPI presets, Insights a11y auditing, Review Tray annotations (multi-DOM, highlighted text, 10–15 Hz viewport/region micro-recordings w/ frame scrubber) |
| **WS67 — Themes 2.0 & UI Polish Layers** | [[spec-themes-2]] | `ws67/integration` | `WS67-1`–`WS67-4` | Categorized token editor moved into Settings, live app + compact preview strip, portable named theme files (save/import/export), editable CSS override layer w/ agent approval, refined 3-layer UI Polish (`Depth` / `Sheen` / `Glass` from `ws41/polish-layer`) |

---

## Summary of Locked Decisions

### 1. QoL, Bugs & Agent Self-Awareness — [[spec-0-30-0-qol-and-fixes]]
- **Beta bug fixes:**
  - Fix wiki recents bleeding across spaces until panel reopen (`src/renderer/src/stores/wiki.ts`).
  - Fix Model Selector effort toggling flashing/breaking when switching across Favorites/Recents (`src/renderer/src/components/shared/AgentSelector.vue`).
  - Fix Antigravity CLI native `ask_question` colliding with Kleron's MCP `kleron_ask_user` UI (bridge or steer in the ACP/Antigravity layer).
- **Core QoL:**
  - **Bounded Settings controls:** Driven declaratively from `src/shared/settings/metadata.ts` (sliders for bounded numeric ranges, segmented toggle groups for small non-boolean option sets instead of dropdowns).
  - **Chat ↔ Editor mode switching:** Two independent toggles — *Chat → Edit* (keep active chat open as a new/side panel or hide) and *Edit → Chat* (promote the most recent/live chat to active).
  - **Middle-click & `Shift+middle-click`:** Middle-click opens in an existing matching panel/tab (reusing it when open); `Shift+middle-click` forces a new panel/split where supported (routing through `resolvePosition` so panels stay off rails). Covers Wiki, Artifacts, Kanban cards, Chat pills, and Explorer.
  - **Kanban workstream group cards:** Double-clicking opens that workstream's scoped view, guarding event propagation against the collapse button inside the header.
- **Agent knowledge, settings & checklists:**
  - **Settings API:** Add a metadata-backed read/search tool (`kleron_get_settings`) and expand approval-gated `kleron_change_settings` using metadata safety flags. Security/permission-relaxing keys (e.g., delegate shell commands, auto-approve) stay **read-only** — agents can inspect and guide the user, never request toggling them. Secrets/credentials remain completely hidden.
  - **Feature teaching:** On-demand `kleron_help` tool backed by a curated built-in guide (panels, modes, workflows, shortcuts) so agents can teach Kleron features without bloating every system prompt.
  - **Unified checklists:** Map native provider checklists (Antigravity `update_steps`, Claude `TodoWrite`, Codex `update_plan`) into `ChatTaskChecklist` alongside `TaskCreate`/`TaskUpdate` and Codex `todo_list`.

### 2. Fresh Mode Upgrades & Threaded Chats — [[spec-fresh-threaded-chats]]
- **Upgrade Fresh Mode in-place:** Keep the Fresh Mode toggle as the entry point, upgrading it to a **Continuous Fresh stream** of collapsible Q&A bursts (each prompt still runs a fresh agent context under the hood).
- **Spin-off:** Promote any fresh burst directly into a standalone chat keeping its transcript/session, with optional WS62 handoff brief in the menu.
- **Element-level spin-off:** Spin off a focused side chat from any individual chat element (e.g., an error result, tool failure, or questionable agent claim), seeded with that block + relevant context.
- **Agent peek tooling:** Read-only group-scoped peek tool (`kleron_chat_peek`) that lists and reads sibling bursts/chats across both Fresh groups and normal Chat Groups (strictly scoped to the current group).

### 3. Browser Panel (Preview 2.0) — [[spec-browser-panel]]
- **Rebrand & Docked Insights:** Preview becomes the **Browser** panel. **Insights** docks inside Browser by default with an undock toggle to its standalone panel mode; docked and standalone Insights are strictly **mutually exclusive** (heavy rendering surfaces).
- **Browser upgrades:** In-panel page tabs (middle-click internal link → new tab) with smart memory throttling on inactive tabs; mobile resolution breakpoints & DPI scaling presets; Accessibility auditing tab inside Insights.
- **Agent-first Annotations (Review Tray → Send to Chat/Card):**
  - Mark **multiple DOM nodes** (preserving source bindings) correlated to numbered text annotations.
  - **Highlight text** on the page correlated to annotations.
  - **10–15 Hz micro-recordings** with Start/Stop capture over **either the whole viewport or a marquee-selected rectangle** (saving context tokens & keeping visual detail crisp), a scrubbable frame strip, and frame-pinned annotations bundled with console/DOM timeline context.

### 4. Themes 2.0 & UI Polish — [[spec-themes-2]]
- **Inline categorized editor:** Move the token editor out of the modal into the Settings surface, organized by category tabs/sections instead of one flat list.
- **Live app + compact preview strip:** Edits apply live to the real app (with Revert/Save) alongside a dedicated compact preview strip inside Settings showcasing controls, chat, code, borders, and effects in one view.
- **Portable theme files:** Save, import, and export named theme files (`*.kleron-theme.json` / user themes directory) bundling base theme, token overrides, UI polish flags, and optional custom CSS.
- **CSS override layer:** Dedicated editable custom CSS layer (in Settings or opened in CodeMirror) with a quick kill-switch/safe toggle; agents can read and propose CSS/theme tweaks via the approval card.
- **UI 2.0 Polish layers:** Bring in and refine the three-layer polish work from `ws41/polish-layer` (**Depth**, **Sheen**, **Glass** — `appearance.polish.depth|sheen|glass`), tuned for dark/light contrast, GPU performance, reduced-motion, and saveable per theme.
