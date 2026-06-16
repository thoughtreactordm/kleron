---
title: Pre-1.0 Backlog Triage
created: '2026-06-16T14:04:42.500Z'
updated: '2026-06-16T15:30:17.877Z'
---
# Pre-1.0 Backlog Triage

Working decision ledger from the interactive triage of [[pre-1-0-backlog-items-priority-given]]. Each item chunked into spec'd kanban cards. **Rhythm:** lock decisions here via Q&A → spawn parallel investigation agents to draft fully file-anchored cards in batches.

**All 30 items triaged.** See the **Workstream / Card Plan** at the bottom for the batch-creation map.

Workstreams: **WS1** PKM Polish (done) · **WS2** KRA Runtime (HTTP providers) · **WS3** Panel Widgets API · **(planned)** Onboarding, Professor, Multi-Panel, Delegator, Polish, Bugs.

---

## Item 1 — KRA Runtime / Ollama · High · ✅ carded (WS2)
- KRA = the **Kleron MCP**. Gap = **agentic harness** (in-process tool loop + core tools), **essential**. Capability **auto-detect** per-model. Expose **Kleron MCP tools** + **rich chat UI** parity.
- **Generalized**: WS2 = provider-agnostic HTTP agentic runtime (Ollama → OpenRouter → Kimi as adapters). Spike `01KV8ABH2TMNY3VZBHDPGCW3QX` emits the implementation breakdown.

## Item 2 — Context menu audit · High
- One card: **audit + ship** renderer-side **Nuxt UI** global fallback (copy/cut/paste/select-all), **plain DOM only**; follow-ons for richer menus. Driver: copy/paste "feels broken."

## Item 3 — Preset drops Dockview edge groups · High · bug
- **Outer/edge-docked groups**, **user-saved presets** only. Edge panels **vanish**; orphan empty container left behind.

## Item 4 — New default layout presets · Medium · depends Item 3
- **Replace** Planning/Building/Debugging/Review with 5: **Orchestration/PM** (L: Explorer·Wiki; Chat; [Kanban·Agents]) · **Minimal/Zen** (Chat; collapsed L Explorer) · **Writing** (L Explorer collapsed; Chat; Wiki) · **Designer** (L Explorer·Git·Agents; Chat; split [Preview·Editor·Terminal]|Insights) · **Agentic** (L Explorer·Agents·Git; Chat; [Terminal·Editor·Kanban]).

## Item 5 — Monaco polish, split editors · Medium → 2 cards
- **5a** within-panel split view only (multi-instance → Item 21). **5b** Monaco audit+fix (IntelliSense/language, find/replace, breadcrumbs/sticky-scroll). Save bug = Item 25.

## Item 6 — Preview webview off-screen on Mac · Low · bug
- PreviewPanel webview off-screen on macOS. User has Mac → actionable. Likely Electron BrowserView positioning.

## Item 7 — Usage tracking · High → 2 cards
- **7a** Claude context-% accuracy (open investigation; bug). **7b** cross-brand parity, **best-effort per brand**, from **stream parsing** (not MCP).

## Item 8 — Chat UI/UX polish · Low → 2 cards
- **8a** entrance/exit animations. **8b** density modes (global): Default/Cozy, Spacious, Compact, Quiet + settings key + palette entry.

## Item 9 — Terminal tab naming · Low
- Shell auto-name + double-click rename OK; **LLM auto-naming dodgy**. **Audit then decide** harden vs deterministic; sign-off before rip-out.

## Item 10 — Pasted/dragged images not pinned · Medium · bug
- **clipboard-paste** + **browser-drag** (blobs) fail. Write to **persistent attachments store** → pinned card surviving reload.

## Item 11 — Onboarding Wizard · High → WS Onboarding
- Cards: wizard shell + first-launch trigger + **re-launch entry** (palette/settings) · model/CLI step (**verify ≥1 working agent**) · appearance/editor step · skip-to-defaults · **feature tour = separate card** (coachmark/spotlight). Re-runnable.

## Item 12 — ACP Integration · Low · research spike
- ACP = Agent Client Protocol (Zed). **Kleron consumes ACP agents**. Spike: payoff + adapter/KRA fit + go/no-go.

## Item 13 — OpenRouter · Low · WS2
- Generalized KRA harness (depends WS2 core). Full agentic + capability detection + API-key settings.

## Item 14 — Kimi · Medium · WS2
- **Both**: direct Moonshot adapter (depends WS2 core) + via OpenRouter when Item 13 lands. Full agentic.

## Item 15 — MCP Marketplace: love or axe · Medium · decision card
- Functional but neglected; bad registry API. Evaluate better API vs **retool into cross-agent MCP manager** (per-agent server access; extend "Installed" tab) → recommend. Value = **manage/assign**.

## Item 16 — Professor Learning Reinforcement · High → WS Professor (phased)
- Teaching layer that learns from feedback; agents read/write via **Kleron MCP tools**. **Professor panel** + **periodic reviews**. Captures concepts/skills, your agent-corrections, project knowledge, learning goals. Reinforce: SRS quizzes + contextual + proactive tips. Creation **agent-driven primary** (user-editable). **SQLite**. Corrections → **user-approved** before durable agent-guidance injection.
- Phases: P1 store+MCP+panel · P2 SRS/reviews · P3 contextual+tips · (+ approval→injection).

## Item 17 — Panel Widgets API · High · ✅ WS3
- Embedded AllUrBase-style widget system → **rebrand to "Kleron"** (Kleron Widgets). **User/third-party panels dock natively**. Sandboxed iframe/webview + capability-gated bridge. Local install for now. **Clean break** on old widgets.

## Item 18 — Top Menu audit + extension · High
- One card: audit + fix/remove broken placeholders + add meaningful actions + **new top-level menus** (Edit/Agent/Help as warranted). Note: `TopMenu.vue` format-churn — revert hook reformatting.

## Item 19 — Media Panel · Medium
- **New dedicated** panel; opened **from File Explorer** (today blank/broken). **Basic display+playback now**; richer controls (zoom/scrub/waveform) follow-on. Bounded by Electron codecs.

## Item 20 — Chat interjections + queue · High → 2 cards
- Never disable input: **always queue + separate interrupt**. **20a** queue (universal). **20b** interrupt (capability-gated mid-turn steering, e.g. Claude stream-session).

## Item 21 — Multi-panel (Chat/Editor/Wiki) · High → WS Multi-Panel
- Generalize Terminal multi-instance. Pop-out **already exists**. Chat lock = gates spawn/accept-tabs (not width). **Infra card** = generalize + Chat lock + **Chat tab naming/context** (cf. Item 9). Per-panel: Chat, **Editor (multi-instance)**, Wiki.

## Item 22 — Model selector upgrade · Medium
- **All** pickers (chat + kanban kickoff + settings) → **shared** UPopover + command palette, **grouped by provider + capability badges**.

## Item 23 — Delegator · Medium → WS Delegator · depends WS2
- Orchestrator calls explicit **'delegate' MCP tool**; delegates **both** subtasks **and** tool ops to cheaper models. Cards: delegate tool, tool-op routing, orchestrator↔cheap pairing/config, result hand-back, chat surfacing, settings.

## Item 24 — Agent panel responsive · Medium
- AgentsPanel **narrow-width** cramped/overflow. **Structural allowed** (breakpoint reflow/collapse; container queries).

## Item 25 — Editor save slow on Ctrl+S · High · bug
- **Format-on-save ON, scales with size.** Two paths (Ctrl+S formats sync, blur-save doesn't). **Keep format-on-save but make it fast** + consistent (non-blocking/incremental).

## Item 26 — Pinning suffices as a prompt · Medium
- **Hybrid**: silent default behavior + subtle editable **hint chip** showing inferred intent. **All pinnable types** w/ per-type defaults (card→"work this card", doc→reference, …). Ties to card-aware MCP reinforcement.

## Item 27 — Tabs normalization · Low
- **In-panel sub-tabs only.** Migrate all (mix of UTabs + custom) to **`UTabs`**, styled like **Wiki sub-tabs** (themed/rounded) but with **close icon always visible** (fix Wiki's hide flaw). Styling + behavior.

## Item 28 — Move add-tab '+' · Low
- Panel group's **add-tab '+'** → immediately **after the last tab** (browser-style), out of the right action container. **Purely positional.**

## Item 29 — Welcome Chat UI · Medium · bug
- **/welcome route only.** Overflow doesn't scroll; prompt box pushed off bottom. Fix flex containment (`min-h-0` + scroll region + pinned prompt). Main ChatPanel fine.

## Item 30 — Welcome Chat MCP tools · Medium
- New **general** Kleron MCP tools (everywhere): **open project, create project, change settings**. Settings tool = **curated safe subset** (model/CLI/appearance/editor; no sensitive). Boosts onboarding (Item 11).

---

# Workstream / Card Plan (batch-creation map)

forceAssignment is ON → every card needs a workstream.

- **WS2 — KRA Runtime:** spike ✅ → (post-spike) shared HTTP-agentic core, marker-grammar scanner, tool loop + core tools, capability detection, Kleron-MCP exposure, Ollama adapter, rich-UI parity; **OpenRouter** (13), **Kimi** (14).
- **WS3 — Panel Widgets API:** rebrand→Kleron, sandboxed widget runtime, panel-registration manifest + Dockview docking, capability bridge, local-install loader.
- **WS (new) Onboarding:** wizard shell+trigger+relaunch, model/CLI step, appearance/editor step, skip-to-defaults, feature tour. (Item 30 MCP tools land general but power onboarding.)
- **WS (new) Professor:** P1 store+MCP+panel · P2 SRS/reviews · P3 contextual+tips · approval→injection.
- **WS (new) Multi-Panel:** infra (multi-instance + Chat lock + chat tab naming) · Chat · Editor · Wiki.
- **WS (new) Delegator:** delegate MCP tool · tool-op routing · pairing/config · hand-back · chat surfacing · settings. (depends WS2)
- **WS (new) Polish (UI/UX):** 2, 4(dep 3), 5a, 5b, 8a, 8b, 9, 18, 19, 22, 24, 26, 27, 28, 30, 15(decision), 12(spike), 7b.
- **WS (new) Bugs:** 3, 6, 7a, 10, 25, 29.

_(Exact Polish/Bugs split + whether 7b/12/15/30 sit in Polish vs their own homes — confirm before creation.)_
