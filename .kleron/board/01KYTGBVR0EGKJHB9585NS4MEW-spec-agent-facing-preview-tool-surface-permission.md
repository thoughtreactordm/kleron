---
taskId: 01KYTGBVR0EGKJHB9585NS4MEW
title: 'Spec: agent-facing preview tool surface + permission model'
status: in-review
priority: high
labels:
  - spec
  - design
  - preview
  - mcp
  - security
workstream: WS18
workstreamId: WS18-1
effort: high
order: 0
created: '2026-07-30T21:54:52.799Z'
updated: '2026-09-03T20:20:00.000Z'
---
**Agent:** _tbd_ (effort: high) · decide the tool surface and the safety model before handing an agent a live browser.

**Goal:** A `[[spec-agent-driven-preview]]` wiki doc defining the agent-facing preview tools, their permission gates, and the boundaries — written before any tool is added.

> **Resolved (2026-09-03):** [[spec-agent-driven-preview]] written — 11 tools across 3 permission tiers (observe / input / evaluate), a turn-bounded per-conversation `gatePreview` grant model, origin-pinned navigation, WS14 screenshot-transport reuse, three `agents.preview.*` settings, and the curated-set decision (navigate + current + snapshot + console). Sibling cards WS18-2..5 reshaped with a "Spec alignment" section each. Branch `ws18/spec`; awaiting review/merge to unblock WS18-2.

### What already exists (verified — this is an extension, not a green field)
- **CDP wrappers** (`src/main/preview/cdp-wrappers.ts`, 637 lines): `inspect()` (`:247` — `DOM.describeNode`, `DOM.getBoxModel`, `CSS.getComputedStyleForNode`, `Accessibility.getPartialAXTree`, `DOM.getOuterHTML`), `screenshot()` (`:306` — `Page.captureScreenshot` with box-model clipping), `evaluate()` (`:431` — `Runtime.evaluate`), `highlight()` (`:548`), and `raw()` (`:725` — arbitrary `<Domain>.<method>` passthrough).
- **Renderer IPC** (`previewInspectorIpc.ts`): `preview:picker:enter/exit`, `preview:inspect:node`, `preview:inspect:resolveEditable`, `preview:highlight`, `preview:evaluate`, `preview:screenshot`, `preview:raw`. Plus session lifecycle in `previewSessionIpc.ts` (`create/start/stop/restart/sleep/wake/list/setBounds/setVisible/sendCommand/capturePage`).
- **Agent tools** (`kleronTools.ts:455-535`): only `kleron_preview_status`, `kleron_preview_start`, `kleron_preview_stop`. All three use the `defineTool` + `gateOr(ctx, name, args, 'Agent wants to …')` approval pattern — that gate is the template for everything this workstream adds.

**So the gap is not capability — it is exposure.** Nearly everything an agent needs is already implemented for the UI and simply has no tool in front of it.

### The Runtime Adapter is Kleron's internal MCP bridge (settled)
The doc's "tighter coupling with agents via Runtime Adapter" means: expose preview control through Kleron's own MCP server. `SettingsRuntimeAdapter.vue:3-4` is the settings surface for exactly this — "Attach Kleron's internal MCP bridge to agent sessions — gives non-Claude agents interactive questions, task checklists, and app tools." So the `kleron_preview_*` tools already in `kleronTools.ts` **are** the Runtime Adapter coupling; this workstream widens it.

**The distribution mechanism is simpler than the WS14 three-channel model — verified:**
- `KLERON_TOOLS` (`kleronTools.ts:2005`) is a **single registry**. `KleronMcpService.ts:29-36` imports it wholesale and serves **the full set** over MCP, so any tool added there reaches Claude, Codex and Cursor with no per-brand work.
- `CURATED_KLERON_TOOL_NAMES` (`curatedKleronToolNames.ts`) is a deliberate **subset** advertised to the in-process http-agentic loop, to keep small local models focused. **No preview tool is in it** (verified: zero matches) — meaning Ollama/OpenRouter models cannot see the preview at all today, including the three tools that already exist.
- So per-tool the question is binary: registry entry (always) + curated-set entry (only if a small local model should get it). MarkerVerb fallback is a third step and only matters for genuinely tool-less models.
- **Decide the curated-set policy in this spec.** Adding seven preview tools to a menu that exists to stay small is a real trade-off, and the answer may be "navigate + screenshot only."

### Questions the spec must answer
1. **Which tools?** Proposed: `kleron_preview_navigate`, `_screenshot`, `_click`, `_type`, `_console`, `_evaluate`, `_snapshot` (accessibility tree). Justify each; a smaller surface an agent uses correctly beats a large one it flails at.
2. **Screenshot transport.** WS14 already solved "agent sees a rendered thing", and `kleron_screenshot_artifact` is already in the curated set. Reuse it; do not invent a second transport ([[ws14-artifacts]]). Confirm which brands can actually consume an image back.
3. **`evaluate` is arbitrary code execution in the page.** Behind a setting, off by default, or not exposed at all? `preview:raw` (arbitrary CDP) is strictly worse — almost certainly not agent-facing.
4. **Approval granularity.** `gateOr` prompts per call. An agent doing a 20-step interaction cannot prompt 20 times. Define session-scoped approval ("allow this agent to drive the preview for this turn") without making it a blanket yes.
5. **Origin boundary.** The preview is a real browser pointed at localhost. Nothing should let an agent navigate it to an arbitrary external URL and interact there. Define an allowlist anchored on the dev server origin. WS14 already established a CDN network allowlist for artifacts — check whether that mechanism transfers.
6. **Curated-set policy** (above) — which preview tools, if any, small local models get.
7. **Settings.** The Runtime Adapter is user-toggleable (`agents.mcp.enabled`). Preview control should degrade honestly when the bridge is off, and any new gate needs its own key in `shared/settings/schema.ts` plus a control in `SettingsRuntimeAdapter.vue` — the schema alone does not surface in the UI.
8. **Feedback to the user.** An agent driving the preview must be visible while it happens — the user watching their app get clicked by something invisible is a bad experience and a bad safety property.

### Deliverable
- `[[spec-agent-driven-preview]]`, with the tool list, schemas, gates, the origin/permission model, and the curated-set decision.
- Reshape the sibling WS18 cards to match — they are provisional until this lands.

### Lifecycle / sign-off
Blocks every other WS18 card. Depends on WS14 patterns. Branch `ws18/spec`. Push → in-review.
