---
taskId: 01KYTGD1EDPTC6H4Z1RC0DRSJZ
title: 'Preview readback: screenshot-to-artifact, console and network'
status: in-progress
priority: high
labels:
  - main
  - preview
  - mcp
  - artifacts
workstream: WS18
workstreamId: WS18-3
workstreamDependsOn:
  - WS14
dependsOn:
  - 01KYTGCDGF94YJR3CXHJJ4K1NR
effort: medium
order: 0
created: '2026-07-30T21:55:31.404Z'
updated: '2026-09-03T21:07:44.852Z'
---
**Agent:** _tbd_ (effort: medium) · the half that actually closes the loop — the agent has to *see* what it did.

**Goal:** An agent can take a screenshot of the running app, read the console, and see failed network requests — so "change code → look → fix" becomes a loop it can run itself.

### Scope
- **`kleron_preview_screenshot({ selector?, fullPage? })`** — wraps the existing `screenshot()` (`cdp-wrappers.ts:306`), which already does box-model clipping via `DOM.getBoxModel` and captures through `Page.captureScreenshot`. The new work is transport, not capture.
  - **Reuse WS14's screenshot-artifact path.** `kleron_screenshot_artifact` already exists and WS14 solved exactly this problem — capture, write to disk, hand the agent something it can consume ([[ws14-artifacts]]). Read that implementation before writing anything; a second screenshot transport is the failure mode this bullet exists to prevent.
  - Be explicit about which brands can consume an image back and what the others get (a path, a description, or a refusal) — a tool that silently returns something the model can't see is worse than no tool.
- **`kleron_preview_console({ since?, level? })`** — buffered console output. `Runtime.consoleAPICalled` + `Runtime.exceptionThrown` need to be subscribed on the session, not polled, so the buffer exists before the agent asks. Check whether `InsightsBridge.ts` already collects this — if so, read from there rather than opening a second subscription.
  - Bound the buffer (ring, like `StreamParserService`'s `MAX_RING_BUFFER = 1000`). A chatty app must not grow memory without limit or blow the tool result size.
- **`kleron_preview_network({ failedOnly? })`** — `Network.responseReceived` / `Network.loadingFailed`. Default to failures only; a full request log is noise an agent will drown in.
- Redaction: console and network payloads can carry tokens and user data. Truncate values, strip `Authorization`-class headers, and cap the result size before it goes into an agent's context.
- Same approval model as the navigation card — readback is lower-risk than input but is not free, and screenshots of a running app can contain anything.

### Verify
- Agent screenshots the preview → an artifact is produced, visible in the panel, and the agent's next message demonstrably reasons about the image (not just the filename).
- Selector-scoped screenshot clips to the right element.
- Trigger a console error in the app → the agent reads it with the stack, and level filtering works.
- Break an API call → it shows up in the failure list with status and URL.
- Chatty app producing thousands of console lines → the buffer stays bounded and the tool result stays a sane size.
- A request with an auth header → redacted in the tool result.
- `npm run lint && npm run typecheck`.

### Spec alignment ([[spec-agent-driven-preview]] §3.1, §3.3, §6, §7, §9)
- **Tier:** observe (default ON, `agents.preview.control`); reuse the `gatePreview('observe', …)` grant from the navigation card — do not re-prompt per call.
- **Two additional tools land here, per spec:**
  - `kleron_preview_snapshot({ selector? })` — pruned accessibility tree via `Accessibility.getFullAXTree` (subtree via `getPartialAXTree`). This is the **text-legible perception path** for vision-less local models and the reason screenshot can stay uncurated.
  - `kleron_preview_evaluate({ expression })` — arbitrary page-context JS via the existing `evaluate()` wrapper, **triple-gated**: setting `agents.preview.allowEvaluate` (default OFF) + its own `gatePreview('evaluate', …)` grant + origin-bound by construction. **Never expose `raw()`/`preview:raw`** (arbitrary CDP) as a tool.
- **Screenshot transport (§6):** reuse `kleron_screenshot_artifact`'s exact return shape — `images:[{base64,mimeType}]` + `screenshotPath` fallback + text summary. Reuse its capture/downscale/write helper; do **not** persist preview shots as artifact records. The `content` JSON must always carry text signal so a vision-less model never gets an image-only dead end.
- **Curated:** add `kleron_preview_snapshot` + `kleron_preview_console`. **Not** screenshot (vision-less local models), not network, not evaluate.
- **Console/network (§7):** subscribe on session-live (check `InsightsBridge.ts` first); bounded ring buffer; `network` defaults `failedOnly`; mandatory redaction (strip `Authorization`-class headers, truncate, cap size).

### Lifecycle / sign-off
Depends on the navigation card; depends on WS14 for the artifact transport. Branch `ws18/preview-readback`. Push → in-review.
