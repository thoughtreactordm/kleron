---
taskId: 01KYTGCDGF94YJR3CXHJJ4K1NR
title: Preview navigation tools + session-scoped approval
status: in-review
priority: high
labels:
  - main
  - preview
  - mcp
  - security
workstream: WS18
workstreamId: WS18-2
dependsOn:
  - 01KYTGBVR0EGKJHB9585NS4MEW
effort: medium
order: 39
created: '2026-07-30T21:55:10.990Z'
updated: '2026-07-30T21:59:12.952Z'
---
**Agent:** _tbd_ (effort: medium) · the smallest useful step: let an agent get to the page it needs to look at.

**Goal:** An agent can navigate the preview within the dev-server origin, know where it is, and wait for the page to be ready — under an approval model that survives a multi-step interaction.

> **In review (2026-09-03):** landed on `ws18/preview-navigation` (stacked on `ws18/spec`). Tools `kleron_preview_navigate` / `_current` / `_reload` (observe tier, gated by `agents.preview.control`, curated navigate+current); `PreviewSessionManager.navigate/reload/current` with bounded wait-for-ready; origin enforcement in `previewOrigin.ts` (pure, tested); the reusable `gatePreview` grant model in `previewGrants.ts` (per-tier, sliding idle-window + revoke, tested); settings toggle + "agent is driving" indicator/revoke. `lint`/`typecheck` clean; 17 new unit tests pass. **Deviation:** true turn-scoping isn't available (Kleron doesn't see MCP-brand turn boundaries) → grants use a sliding idle window + explicit revoke; spec §4 reconciled.

### Scope
- **Tools** (`kleronTools.ts`, `defineTool` + `gateOr`, following `kleron_preview_start` at `:476` as the template):
  - `kleron_preview_navigate({ path })` — path relative to the session's origin, not an arbitrary URL. Returns the resolved URL and load status.
  - `kleron_preview_current` — current URL, title, load state, and whether the page errored.
  - `kleron_preview_reload`
- **Distribution is one registry, not three channels** (verified): appending to `KLERON_TOOLS` (`kleronTools.ts:2005`) is sufficient for Claude/Codex/Cursor, because `KleronMcpService.ts:29-36` serves the full registry over the Runtime Adapter's MCP bridge. Separately decide — per the spec's curated-set policy — whether these belong in `CURATED_KLERON_TOOL_NAMES`, which is the only way an http-agentic (Ollama/OpenRouter) model can see them. **No preview tool is curated today**, so that set is where "small local models can use the preview" is won or lost.
- **Origin enforcement in main, once.** The tool takes a path and resolves it against the session's own URL. An absolute off-origin URL is rejected with a clear tool error, not silently rewritten. Do not put this check in the renderer or in the tool schema description — the schema is a hint, the gate is the enforcement.
- **Session-scoped approval** — implement the spec's granularity decision. `gateOr` per call is unusable across a 20-step interaction; the likely shape is a per-conversation "preview control" grant with a visible, revocable indicator and an automatic expiry at turn end.
- **Wait-for-ready.** Navigation returning before the SPA has rendered will make every downstream screenshot useless. Use `Page.loadEventFired` / a network-idle heuristic; expose a bounded timeout and return a truthful ready/not-ready rather than blocking forever.
- Error clearly when no preview session is running; point the agent at `kleron_preview_start` rather than failing opaquely. Same when the Runtime Adapter itself is off (`agents.mcp.enabled` false) — though in that case the agent won't see the tool at all, which is the honest outcome.

### Verify
- With a Vite dev server running: agent navigates to a route, `kleron_preview_current` reflects it, the Preview panel visibly follows. Confirm across Claude, Codex and Cursor — one registry entry should cover all three with no per-brand work.
- Absolute external URL → rejected, preview unmoved, agent gets an actionable error.
- Navigate to a route that 404s in the app → truthful status, not a false success.
- Approval: first navigation prompts; subsequent ones in the same turn don't; the grant is visible and revocable; it does not survive the turn.
- No preview running → clear error.
- `npm run lint && npm run typecheck` plus tool tests (keep them electron-free — [[vitest-no-electron-stub]]).

### Spec alignment ([[spec-agent-driven-preview]] §3.1, §4, §5, §8, §9)
- **Tier:** observe (default ON via `agents.preview.control`). `navigate`/`reload` stay in the observe tier because they cannot leave origin and submit no data.
- **Grant helper:** implement `gatePreview(ctx, 'observe', args, message)` here — this is the shared session-scoped, turn-bounded grant the readback/input cards reuse. Not raw `gateOr` per call.
- **New plumbing:** no navigate API exists today (URL is `PreviewSessionManager`-owned; only a `url-detected` event is surfaced). Add `manager.navigate(sessionId, url)` = `Page.navigate` + the shared wait-for-ready.
- **Gate wiring:** extend `kleronToolGateInput()`/`KleronToolGateInput` with the preview setting flags so these tools are *not advertised* when `agents.preview.control` is off (honest degrade, not an erroring stub).
- **Curated:** add `kleron_preview_navigate` + `kleron_preview_current` to `CURATED_KLERON_TOOL_NAMES` (text-legible; small-model look loop). Not `reload`.
- **Feedback:** wire the persistent "agent is driving" indicator + revoke here (§10) — it is the revoke control for the grant.

### Lifecycle / sign-off
Depends on the spec card. Blocks the input and readback cards. Serialize against other cards touching `kleronTools.ts`. Branch `ws18/preview-navigation`. Push → in-review.
