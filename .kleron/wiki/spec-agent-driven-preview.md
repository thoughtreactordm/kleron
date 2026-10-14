---
title: 'Spec: Agent-driven preview — tool surface + permission model'
created: '2026-09-03T20:20:00.000Z'
updated: '2026-10-12T16:00:00.000Z'
status: draft
milestone: post-1.0 (polish / detail)
owner: Michael
workstream: WS18
---
# Spec: Agent-driven preview

> The tool surface, permission model, and boundaries for handing an LLM agent a live, running browser pointed at the user's dev server — decided **before** any tool is added. Realized by workstream **WS18** (WS18-1 = this spec; WS18-2..5 implement it).

**Status:** draft, blocks all other WS18 cards. Depends on WS14 patterns ([[spec-artifacts]], [[ws14-artifacts]]).

---

## 1. Premise — the gap is exposure, not capability

Nearly everything an agent needs to drive the preview is **already implemented for the UI** and simply has no tool in front of it (verified against HEAD):

- **CDP wrappers** — `src/main/preview/cdp-wrappers.ts`: `inspect()` (`DOM.describeNode` + `getBoxModel` + `CSS.getComputedStyleForNode` + `Accessibility.getPartialAXTree` + `getOuterHTML`), `screenshot()` (`Page.captureScreenshot` with box-model clipping), `evaluate()` (`Runtime.evaluate`, `returnByValue`), `highlight()`, and `raw()` (arbitrary `<Domain>.<method>`). Every wrapper runs `assertLive()` first (throws `no_session` / `detached`). Errors are classified into a `PreviewError` taxonomy.
- **Renderer IPC** — `previewInspectorIpc.ts` (`preview:inspect:node`, `:resolveEditable`, `:highlight`, `:evaluate`, `:screenshot`, `:raw`, picker enter/exit) and `previewSessionIpc.ts` (`create/start/stop/restart/sleep/wake/list/setBounds/setVisible/sendCommand/capturePage`).
- **Agent tools** — `kleronTools.ts`: only `kleron_preview_status`, `kleron_preview_start`, `kleron_preview_stop`, all `gate: gateAlways` and all prompting per-call via `gateOr`.

**Two capabilities do *not* exist yet and this spec must account for them:**

1. **Navigation.** There is no navigate/loadURL API in the IPC or wrapper layer. A session's URL is owned by `PreviewSessionManager` and only surfaced via a `url-detected` push event. WS18-2 must add a `manager.navigate(sessionId, url)` (CDP `Page.navigate` + wait-for-load) — it is new plumbing, not an exposure of existing plumbing.
2. **Input dispatch.** `cdp-wrappers.ts` wraps DOM/CSS/Accessibility/Runtime/Page but **not the `Input` domain**. WS18-4 must add `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` wrappers alongside the existing ones.

Everything else is transport + a permission model in front of code that already ships.

---

## 2. Distribution — one registry, settled

- `KLERON_TOOLS` (`kleronTools.ts`) is a **single array**. `KleronMcpService.buildServerFor()` iterates it and registers every tool whose `gate(gateInput)` predicate passes — so **one registry entry reaches Claude, Codex and Cursor** over the MCP bridge with no per-brand work.
- `CURATED_KLERON_TOOL_NAMES` is a deliberately small **subset** advertised to the in-process http-agentic loop (Ollama/OpenRouter). **No `kleron_preview_*` tool is curated today** — so http-agentic models cannot see the preview at all, including the three tools that already exist. §9 decides which change.
- Per tool the decision is therefore binary: **registry entry (always)** + **curated-set entry (only if a small local model should get it)**. The MarkerVerb fallback is a third step that matters only for genuinely tool-less brands and is out of scope here.

The whole surface is gated first by `agents.mcp.enabled`: when the Runtime Adapter bridge is off, `KleronMcpService` never attaches and **no preview tool is advertised**. That is the honest degraded state — §8.

---

## 3. The tool surface

Eleven new tools, organized into three permission tiers (§4). Existing `kleron_preview_start/stop/status` are unchanged. `defineTool` shape: `{ name, description, inputSchema (zod raw shape), gate, handler }`; handlers receive `ctx = { conversationId, brand, emit, requestDecision }` and reach the session via `getPreviewSessionManager()` filtered by `getCurrentProjectPath()` (there is no `sessionId` on `ctx`).

### 3.1 Observe tier — read the running app (default ON)

| Tool | Input | Returns | Wraps |
|---|---|---|---|
| `kleron_preview_navigate` | `{ path: string }` | resolved URL, `ready` bool, HTTP-ish load status, `errored` bool | new `manager.navigate()` → `Page.navigate` + wait-for-ready |
| `kleron_preview_current` | `{}` | current URL, title, load state, `errored` | `manager` state + a lightweight `evaluate('document.title')` |
| `kleron_preview_reload` | `{}` | `ready` bool, status | `Page.reload` + wait-for-ready |
| `kleron_preview_screenshot` | `{ selector?: string, fullPage?: boolean }` | image (§6) + `path` fallback + size | existing `screenshot()` |
| `kleron_preview_snapshot` | `{ selector?: string }` | pruned accessibility tree / role-name outline (text) | `Accessibility.getFullAXTree` (new) or `getPartialAXTree` for a subtree |
| `kleron_preview_console` | `{ since?: number, level?: 'error'\|'warn'\|'log'\|'info' }` | buffered console lines (§7) | `Runtime.consoleAPICalled` + `Runtime.exceptionThrown` subscription |
| `kleron_preview_network` | `{ failedOnly?: boolean }` | request list, failures by default (§7) | `Network.responseReceived` / `Network.loadingFailed` |
| `kleron_preview_wait_for` *(WS18-13)* | `{ selector?, text?, gone?, networkIdle?, timeoutMs? }` | `met` + `waitedMs`, or an error naming what was still missing | polled page check over `Runtime.evaluate` (internal, not the evaluate tool) + readback's in-flight count |
| `kleron_preview_viewport` *(WS18-13)* | `{ width?, height?, deviceScaleFactor?, mobile?, reset? }` | the override and the layout viewport the page now reports | `Emulation.setDeviceMetricsOverride` / `clearDeviceMetricsOverride` |

`navigate`/`reload` mutate what is on screen but **cannot leave the dev-server origin** (§5) and submit no user data, so they sit in the observe tier. `wait_for` only reads. `viewport` changes how the page lays out but submits nothing and reaches no API, so it is observe too (WS18-13 call). The override is kept on the session record and re-applied on a debugger re-attach. A fresh view (start, restart, wake) drops it, and so does the user revoking agent control. `snapshot` is the **text-legible alternative to `screenshot`** — the primary way a vision-less local model perceives the page.

### 3.2 Input tier — interact (default OFF)

| Tool | Input | Returns |
|---|---|---|
| `kleron_preview_click` | `{ selector: string }` | settle status, or a distinct error for match-none / match-many / off-screen |
| `kleron_preview_type` | `{ selector: string, text: string, clear?: boolean, submit?: boolean, perKey?: boolean }` | settle status |
| `kleron_preview_press` *(WS18-13)* | `{ key: string, modifiers?: ('Alt'\|'Control'\|'Meta'\|'Shift')[] }` (`key` may be a chord, `"Shift+Tab"`) | settle status + the element focused afterwards |
| `kleron_preview_hover` *(WS18-13)* | `{ selector: string }` | settle status |
| `kleron_preview_scroll` *(WS18-13)* | `{ selector?: string, dy: number }` | settle status + page `scrollY` / `pageMovedBy` |

Real CDP `Input` events, **not** `element.click()` via `evaluate` — synthetic DOM events skip pointer/focus behavior and produce false passes on exactly the interactions worth testing. Selector → center point via `DOM.getBoxModel` (already used by `screenshot()`); scroll-into-view before dispatch; `submit` sends Enter. Every input tool ends with the shared post-action settle (§3.4).

**As built (WS18-13).** `type` inserts plain text with `Input.insertText` (one round-trip, still fires `input`); newlines and tabs are real Enter/Tab presses, and `perKey:true` restores per-character key events for pages that listen on keydown/keyup. `clear` selects the focused field's contents and deletes them with a real Backspace. `press` resolves key names through the electron-free table in `previewKeys.ts`, which supplies the virtual key codes that make Tab move focus and Enter submit. `scroll` dispatches a real `mouseWheel` at the selector's centre or the viewport's centre, replacing the `to: top|bottom` shape. It was cut in WS18-4 and came back because lazy lists load on real wheel input.

### 3.3 Power tier — evaluate (default OFF, opt-in)

| Tool | Input | Returns |
|---|---|---|
| `kleron_preview_evaluate` | `{ expression: string }` | `Runtime.evaluate` result by value |

Arbitrary JS in the page context. Genuinely useful (assert computed state, read a store, poll a condition) and the wrapper already exists, but it is arbitrary code execution, so it is **triple-gated**: setting `agents.preview.allowEvaluate` (off) + its own session grant + origin-bound by construction (it runs in the page, which the origin boundary already pins to localhost).

**`raw()` / `preview:raw` (arbitrary CDP) is never exposed as an agent tool.** Arbitrary `<Domain>.<method>` is strictly worse than page-context `evaluate` — it can reach `Page.navigate`, `Browser`, `Target`, the filesystem via `Page.setDownloadBehavior`, etc. It stays a UI-only affordance.

### 3.4 Shared: wait-for-ready / post-action settle

One mechanism, shared by `navigate`, `reload`, and all input tools (do not build two): after the action, wait on `Page.loadEventFired` + a short network-idle / DOM-mutation-quiet heuristic, with a **bounded timeout** that returns a truthful `ready: false` rather than blocking forever. This is what makes the self-review loop (WS18-5) work — a screenshot taken before HMR/SPA render "verifies" the wrong frame. Folding the wait into the actions is one fewer thing for the model to get wrong, and it stays the default.

**As built (WS18-13).** The settle is `settleOn` in `previewSettle.ts`. It returns on whichever comes first: the page loaded, or the DOM went quiet and painted with no request in flight. The quiet-and-painted check is an in-page MutationObserver plus two rAFs, run over `Runtime.evaluate` as internal plumbing. The in-flight count comes from readback's buffer, ignoring EventSource/WebSocket and anything older than 10 s. A cross-document navigation discards the probe of the old page and re-probes at dom-ready, so a click that navigates is never reported settled on the page it left. Results carry `settledBy: load | quiet | error | timeout`. Caps: 1.5 s for actions that may navigate, 500 ms otherwise, and 600 ms for screenshots, which use a 250 ms quiet window because HMR can land a beat after the edit. `Page.lifecycleEvent` was not used: it is per-document, and an SPA route change never fires it. The deferred `wait_stable` shipped as **`kleron_preview_wait_for`**, for conditions the generic settle can't know about: a lazily rendered element, a spinner going away, the network going idle.

### 3.5 The self-review loop (WS18-5)

The payoff the whole surface exists for: the agent changes the app, then **checks its own work** without the user prompting each step. The loop, per brand:

1. **Edit** — the agent changes a component (its own file tools, outside this surface).
2. **Settle** — HMR/SPA re-render takes a beat; the wait is folded into the next observe call (§3.4) and into `screenshot` itself, so the agent never races the frame. No wait tool to forget: `wait_for` (WS18-13) is for an explicit condition, not routine settling.
3. **Look** — vision-capable brands `screenshot`; vision-less/local brands `snapshot` + `console` (the curated look loop, §9). `current` confirms where the preview is first.
4. **Judge** — compare what rendered against intent; read `console`/`network` for the errors a screenshot can't show.
5. **Iterate or stop** — wrong → back to step 1; right → report. **Can't tell** (no session, dev server down, HMR stalled) → say so: the observe tools fail loud or return `running:false` with a note (§7) rather than letting a confident wrong "looks good" through.

**Discoverability is the whole problem** — tools that exist but are never invoked deliver nothing. Two levers, no third path (§10): a live preview injects a **nudge** on the tool results the agent already reads, and Claude — which ignores tool descriptions — additionally carries a **standing system-prompt steer** naming the loop. Both are gated on `agents.preview.control`: off → the tools are unadvertised and both nudge and steer go silent, so there is no half-state that steers toward tools that aren't there.

Which brands run the loop unprompted and which need the steer turned up is a WS18-5 deliverable and what tunes the steer (§10). Wiring the loop as a first-class Ouro guard was a noted follow-up, dropped when Ouro was removed (§13.3).

---

## 4. Permission model — tiered, session-scoped, idle-window

`gateOr` prompts **per call**. An agent running a 20-step edit→look→fix loop cannot answer 20 prompts. But a blanket "yes" to a live browser is exactly the property we must not hand out. The resolution is a **grant**, not a mode.

**Shape:** a per-`conversationId`, per-tier grant record held in main (implemented in `previewGrants.ts`):

```ts
interface PreviewGrant {
  tiers: Set<'observe' | 'input' | 'evaluate'>
  lastUsedAt: number        // sliding idle-window anchor
}
```

A new gate helper — `gatePreview(ctx, tier, toolName, args, message)` — replaces the raw `gateOr` for preview tools:

1. If a live grant holding **exactly this tier** exists for this conversation, slide its window (`touch`) and allow **without prompting**.
2. Otherwise call `ctx.requestDecision(...)` with a message naming the tier. On allow, record the grant + broadcast the indicator; on deny, return `declined(...)`; on detach/timeout, return the `gateOr` detach error verbatim.

**Rules:**

- **Tiers do not imply each other.** An observe grant never authorizes input or evaluate. Input and evaluate each require their own explicit grant even if observe is already granted — clicking the user's running app is categorically different from screenshotting it.
- **Idle-window scope, not strict turn-scope (implementation reality).** The ideal is a grant that expires at the end of the agent turn it was issued in. But Kleron does **not** observe the turn boundaries of the MCP-brand CLIs — Claude/Codex/Cursor drive their own turns opaquely, and the only signal reaching the tool layer is the individual tool call (`clearKleronToolConversation` fires on *session* end, not per turn). So a grant is scoped by a **sliding idle window** (`PREVIEW_GRANT_IDLE_MS`, 2 min): it stays live while the agent is actively driving the preview and lapses once it stops, so it never silently persists across an idle gap into an unrelated later turn. Combined with the always-visible revoke and the session-end clear, this approximates turn-scoping without a turn signal. A true turn boundary is a future enhancement if turn-detection is ever plumbed to this layer.
- **Visible and revocable.** While any grant is live, the Preview panel shows the "agent is driving" indicator (§10), which **is** the revoke control. Revoking drops all tiers immediately (`preview:revokeAgentControl` IPC → `revokeAgentPreviewControl`) and the next tool call re-prompts.
- **Settings are the outer gate.** `agents.preview.control=false` → observe tools not advertised at all (enforced by `gatePreviewControl` in **both** the MCP registration and the http-agentic catalog). `allowInput`/`allowEvaluate=false` → those tools not advertised. A tool the user disabled can never reach the grant path.

This is the granularity answer to WS18-2/-3/-4's shared "same approval model as the navigation card."

---

## 5. Origin boundary

The preview is a **real Chromium view pointed at the user's dev server** (e.g. `http://localhost:5173`). Nothing may let an agent navigate it to an arbitrary external origin and interact there — that turns a dev tool into an SSRF/again-the-user's-cookies hazard.

**Enforcement (primary, in main, once):** `kleron_preview_navigate` takes a **path**, not a URL. It resolves `new URL(path, session.url)` and **rejects** any result whose origin ≠ the session's origin, with a clear tool error — never silently rewritten, never enforced in the renderer or the schema description (the schema is a hint; the gate is the enforcement).

**Defense in depth:** install a `will-navigate` / `will-redirect` handler on the preview `WebContentsView`'s `webContents` that blocks top-level cross-origin navigations, so neither an in-page link the agent clicks nor an `evaluate('location=...')` can slip the boundary the navigate tool guards.

**Does the WS14 artifact network allowlist transfer?** Its *philosophy* does (deny-by-default, tolerant host normalization in `artifactNetworkPolicy.ts`), its *code* does not — and the reason is instructive:

- The artifact policy is a `session.webRequest.onBeforeRequest` hook on a **non-persistent `artifact:<id>` partition**, and it **refuses loopback** (`localhost`, `127.0.0.1`) precisely so agent-authored HTML cannot phone the user's dev servers.
- The preview's allowed origin **is** loopback. The concern is inverted: we permit exactly the origin artifacts forbid, and forbid the wider internet artifacts partially allow.

So preview origin control is a navigation guard, not a subresource-request allowlist. A dev app legitimately loads third-party subresources (fonts, analytics, APIs); throttling those would break the very app under review. We gate **top-level navigation origin**, not every request. (Reuse the `normalizeAllowlistEntry` host-matching helper if a future multi-origin dev setup — e.g. an API on a second port — needs an opt-in companion-origin list; not needed for v1.)

---

## 6. Screenshot transport — reuse WS14, do not invent a second one

`kleron_screenshot_artifact` already solved "hand an agent a rendered image" and is **already in the curated set**. Its transport is a `ToolResult` carrying an `images: [{ base64, mimeType }]` block **plus** a `screenshotPath` fallback and a text summary. `kleron_preview_screenshot` returns the **same shape** ([[ws14-artifacts]]):

```ts
return {
  content: JSON.stringify({ url, selector, width, height, screenshotPath, downscaled }),
  isError: false,
  images: [{ base64, mimeType }]
}
```

- **Reuse the capture + downscale + write-to-disk helper** behind `kleron_screenshot_artifact`; do not open a parallel path. The difference is only the *source* (a live preview session vs. an artifact partition), not the return.
- A preview screenshot is **not** persisted as an artifact record (the user does not curate transient screenshots of their own app). It is an inline image in the tool result, with the on-disk `screenshotPath` as the durable fallback.
- **Brand consumption (design contract; empirically confirmed in WS18-3's Verify):** brands with vision consume the `images` block (Claude via MCP image content; GPT-class Codex; Cursor). Vision-less models — most http-agentic local models — receive the `screenshotPath` + the text summary and, critically, **`kleron_preview_snapshot`** as their real perception path. **The tool never returns *only* an image**: the JSON `content` always carries enough text (URL, dimensions, and — when relevant — console error count) that a text-only model gets signal, not a dead end.

---

## 7. Console & network readback

- **Subscribe, don't poll.** `Runtime.consoleAPICalled` + `Runtime.exceptionThrown` (console) and `Network.responseReceived` + `Network.loadingFailed` (network) must be attached to the session **when it goes live**, so the buffer already exists when the agent asks. **Check `InsightsBridge.ts` first** — if it already collects console for the Insights panel, read from that buffer rather than opening a second subscription.
- **Bounded ring buffer** (pattern: `StreamParserService`'s `MAX_RING_BUFFER = 1000`). A chatty app must not grow memory unbounded or blow the tool-result size.
- **`network` defaults to `failedOnly: true`.** A full request log is noise an agent drowns in; failures are the signal.
- **Redaction is mandatory.** Console/network payloads carry tokens and user data. Strip `Authorization`-class headers, truncate values, and cap total result size **before** it enters an agent's context.

---

## 8. Settings — new keys

Three new keys, all under `agents.preview.*`, following the established 4-step wiring (types.ts → defaults.ts → metadata.ts → `SettingsRuntimeAdapter.vue` control) — the schema alone does not surface in the UI.

| Key | Type | Default | Description |
|---|---|---|---|
| `agents.preview.control` | boolean | `true` | Let agents observe the live preview — navigate it (within your dev-server origin), screenshot it, read its console and network. |
| `agents.preview.allowInput` | boolean | `false` | Let agents click, type and scroll in the live preview. Off by default — this drives your running app. |
| `agents.preview.allowEvaluate` | boolean | `false` | Let agents run arbitrary JavaScript in the live preview page. Advanced; off by default. |

- **Gate wiring:** extend `kleronToolGateInput()` / `KleronToolGateInput` to carry these three flags (read from the settings store in `KleronMcpService.toolContext`/`buildServerFor`), so each preview tool's `gate` predicate can exclude itself when its setting is off. This is what makes the degraded state honest: **off → not advertised**, never a registered-but-erroring stub.
- **UI:** three switches in `SettingsRuntimeAdapter.vue` (the Runtime Adapter is the correct home — it already owns `agents.mcp.*`), `allowInput`/`allowEvaluate` visually disabled when `agents.mcp.enabled` or `agents.preview.control` is off. Computed getter/setter per the file's existing pattern.
- `agents.mcp.enabled=false` remains the master kill switch — the whole bridge detaches and no preview (or other kleron) tool is advertised.

---

## 9. Curated-set policy

Adding tools to `CURATED_KLERON_TOOL_NAMES` — a set that exists to keep small local models focused — is a real trade-off. **Decision:** curate the **text-legible observe loop only**:

```
kleron_preview_navigate
kleron_preview_current
kleron_preview_snapshot
kleron_preview_console
```

**Rationale:**
- These four are the look loop a small model can actually *use*: go somewhere, know where it is, read the page as a role/name tree, read the errors — all **text**.
- **`kleron_preview_screenshot` is deliberately excluded** from the curated set: the http-agentic path targets local models that usually **lack vision**, so an image is a dead end for them; `snapshot` is their perception path. (Vision-capable MCP brands still get screenshot via the full registry.)
- `network` excluded to keep the set minimal (failures usually also surface in `console`); revisit if experience shows it earns its slot.
- **`click`/`type`/`press`/`hover`/`scroll`/`evaluate` are never curated** — input mutates the user's app and evaluate is arbitrary code; both are high-risk surfaces we do not hand to the smallest, least steerable models by default.
- **`wait_for` and `viewport` are not curated (WS18-13).** Both are observe tier and safe, but they serve the screenshot loop: a viewport change is only legible in an image, and the snapshot loop already settles through `navigate`. Keeping the curated set minimal outweighs them. Revisit `wait_for` if a text-only model is seen sleeping or re-polling `snapshot`.

This is a starting policy, tunable once WS18-5's per-brand experiment reports which models use what.

---

## 10. User-visible feedback — "an agent is driving"

An agent clicking the user's app while the user watches, with no indication of what or why, is both a bad experience and a bad safety property.

- **Persistent indicator.** While any preview grant is live for a conversation, the Preview panel shows a banner/chrome — e.g. *"Claude is controlling this preview"* — with the conversation identified and a **Stop** button that revokes the grant (§4). The indicator **is** the revoke control; no second surface.
- **Per-action signal for input.** Input-tier actions pulse/flash the target (reuse `highlight()` on the resolved node before dispatch) so a click is visibly attributable.
- **Emission path.** Tools signal grant state and per-action events through the existing `ctx.emit(StreamEvent)` channel (or a dedicated `preview:agent-activity` push), consumed by the Preview panel — no new IPC spine.
- **Discoverability nudge + steer (WS18-5, realized).** Two levers on the paths that already exist, no third. (1) A live preview injects a card-family nudge — *"a preview is running at `<url>`; screenshot or snapshot it to verify"* — from `previewNudge()` folded into `nudgeBlocks()`, appended to the same `appendNudge` results as the lifecycle nudge and only while a session is live under `agents.preview.control`. (2) Claude additionally carries a standing `--append-system-prompt` steer naming the loop (Opus ignores tool descriptions; the system-prompt is the real lever — [[claude-ignores-mcp-tool-descriptions]]), reusing the delegator's injection point (one combined append, since a repeated flag keeps only its last value) and gated on the same `agents.preview.control` toggle. It is **not** a parallel prompt path, and it is **not** wired to the delegator's *strength* setting — that steers delegation; preview steer is on whenever preview control is. Off → both silent.

---

## 11. Boundaries & non-goals

- **No `raw` CDP tool.** Arbitrary `<Domain>.<method>` stays UI-only (§3.3).
- **No off-origin navigation.** Ever (§5).
- **No second screenshot transport, no artifact record for preview shots** (§6).
- **No blanket / cross-turn "always allow preview."** Grants are per-tier and per-turn (§4). (`agents.mcp.alwaysAllow` auto-approval is out of scope for preview tools in v1 — the grant model is the approval story.)
- **No preview for the `pi` brand** — it has `NO_MCP_INJECTION` and no marker fallback; it degrades to nothing, gracefully, as with artifacts ([[ws14-artifacts]]).
- **No polling-based console/network** (§7).

---

## 12. Card map — how WS18 realizes this

| Card | Delivers | Tier / gate | Curated |
|---|---|---|---|
| **WS18-1** (this) | the spec | — | — |
| **WS18-2** navigation | `navigate`, `current`, `reload`; new `manager.navigate()`; origin guard; wait-for-ready; the `gatePreview` grant helper + observe grant; `agents.preview.control` | observe | navigate, current |
| **WS18-3** readback | `screenshot` (WS14 transport), `snapshot`, `console`, `network`; ring buffer + redaction; `evaluate` behind `agents.preview.allowEvaluate` + evaluate grant | observe (+ evaluate) | snapshot, console |
| **WS18-4** input | `click`, `type`, `scroll`; new `Input.*` wrappers; input grant + `agents.preview.allowInput`; per-action highlight; shared settle | input | none |
| **WS18-13** interaction gaps | smart settle (`settleOn`: load, or DOM quiet + paint + no in-flight requests); `wait_for`, `viewport`; `press`, `hover`, `scroll`; `type` via `insertText` + `clear`/`perKey` | observe (wait_for, viewport) · input (press, hover, scroll) | none |
| **WS18-5** self-review loop | the preview nudge (`previewNudge` in `nudgeBlocks`) + standing Claude steer (`PREVIEW_GUIDANCE`); settle folded into `screenshot`; console/network `running:false` honesty note; Ouro guard integration (if cheap); the per-brand "who uses it unprompted" experiment | — | — |

Sibling cards are reshaped to reference this spec's tier names, grant helper (`gatePreview`), setting keys, and curated decisions rather than restating them.

---

## 13. Open questions (deferred, not blocking)

1. **Companion origins.** A dev setup with an API on a second localhost port would fail the single-origin navigate guard. Deferred: add an opt-in `agents.preview.companionOrigins` list reusing `normalizeAllowlistEntry` only if a real project needs it.
2. ~~**`insertText` vs per-key dispatch** for `type`~~ — resolved in WS18-13: `insertText` by default (200 characters in one round-trip), with per-key available as `perKey:true`.
3. **Ouro guard** — wiring a "screenshot → judge → continue/escalate" preview step as a first-class Ouro guard was noted as a WS18-5 follow-up ([[ws13-ouro-loop-editor]]). Dropped: Ouro was removed on 2026-10-12.
