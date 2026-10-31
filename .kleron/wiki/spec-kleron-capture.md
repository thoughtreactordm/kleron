---
title: 'Spec: Kleron Capture (send prompts and page context from other apps)'
created: '2026-10-31T04:10:38.945Z'
updated: '2026-10-31T04:10:38.945Z'
---
# Spec: Kleron Capture (send prompts and page context from other apps)

Workstream: proposed, not created. Card ids below are placeholders (`CAP-n`).
Status: **draft 2026-10-31**, from a Q&A in chat. Not yet reviewed, cards not cut.

## 1. Why

While building an app, you notice something in the running page: a broken button, wrong copy, a console error. Today, getting that into Kleron means copying a URL, a selector or some text by hand, switching windows, pinning it and then writing the prompt.

Capture closes that gap. A small **helper widget** injected into the app you are developing lets you type a prompt and attach what you are looking at: selected text, a picked element, recent console errors and the URL. You send it to Kleron, and Kleron asks where it goes:

- **Pin & draft** to the current chat
- **New chat**
- **Hand to Familiar**

Later, the same endpoint takes captures from a CLI (`cmd | kleron-send`) and, optionally, a global hotkey for text selected in any app.

Capture is local-first, optional and lives at the edge. It is a loopback endpoint plus a script, and no core workflow depends on it (Golden Rule 3).

## 2. What exists today

Kleron already does almost everything on the receiving side. What is missing is a way in from outside the app.

| Piece | Where | Notes |
|---|---|---|
| Context card types | `src/shared/contextCards.ts` | `pasted-text`, `element-selection`, `insight`, `image` cover every capture field. There is no `url` type, and none is needed (§4.4). |
| Pinning | `useContextCardsStore().add(card, trayKey)` in `src/renderer/src/stores/contextCards.ts` | Trays are keyed by conversation id or a Familiar tray key ([[spec-familiar-sidekick]] SK10). |
| Composer draft | `chatStore.setDraftFor(convId, text)`, `chatStore.createConversation()` in `src/renderer/src/stores/chat.ts` | No single "new chat with draft and pins" call exists yet. |
| Element pick shape | `SelectedElement` / `PreviewSelection` in `src/shared/preview/types.ts`, `selectionToContextCard` in `PreviewPanel.vue` | The Preview picker produces this over CDP. Capture should produce the same card. |
| Familiar intake | `familiar.supervise(SuperviseInput)` (`text`, `context`, `contextPins`) | Pins already work through the owner UI path. `kleron_familiar_handoff` takes file and card pins only, so capture uses `supervise`. |
| Loopback HTTP | `KleronMcpService` on `127.0.0.1`, ephemeral port | Serves only `/mcp/<token>` and `/gate/<id>`. A browser script can't find an ephemeral port. |
| OS-level inbound | none | No protocol handler. `second-instance` only shows the window. No `globalShortcut` usage anywhere. |
| Visibility-aware notices | Familiar approvals (WS31-11) | Route by whether the window is visible. Reuse this for captures that arrive while Kleron is hidden. |

Planned specs this one touches:

- [[spec-kleron-remote]] (draft, nothing built) plans `RemoteGateway` (fixed port, pairing code, hashed device tokens, Revoke) and an intent bridge (`remote:intent` + `useRemoteBridge`) for `send` / `newChat`. Capture needs both ideas. See C3 and C4.
- [[spec-familiar-p3]] (planned, WS31-73..84) adds `openRequest(...)`, the `'event'` request source and trust caps for requests that start outside Kleron. Capture adds one more source (C7).

## 3. Decisions

| # | Decision |
|---|---|
| C1 | **Kleron decides where a capture goes, not the helper.** Every capture lands as a routing toast in Kleron. The helper never sees the chat list, and a web page can't start agent work without the owner's click. The helper's `destination` field is only a hint that preselects an action. |
| C2 | **Prompts land as drafts by default.** Pin & draft fills the composer and pins the cards, and the owner presses Enter. The toast also offers **Send**, which sends immediately because the owner clicked it. |
| C3 | **Capture gets its own loopback server on a fixed port** (`capture.port`, default `47822`). It is not on `KleronMcpService` (whose ephemeral port is a feature) or on `RemoteGateway` (which `tailscale serve` exposes to the tailnet). Capture must never be reachable off-machine. |
| C4 | **One pairing and token module, shared with Remote.** Hashed tokens, revoke, rate limits. Whichever of Capture or Remote lands first builds it in `src/main/services/pairing/`, and the other adopts it. The same goes for routing: the renderer bridge that turns an external intent into "pin / draft / new chat / send" is built once. If Capture lands first, Remote's §3.3 intent bridge becomes a consumer of it. |
| C5 | **Browser origins pair once, with approval in Kleron.** An unpaired helper asks to pair. Kleron shows "Allow `http://localhost:3000` to send captures?", and approving issues a per-origin token that the helper stores in that origin's `localStorage`. Pairing and the origin allow-list are one step. |
| C6 | **Kleron serves the helper.** `GET /helper.js` on the capture server, used as `<script src="http://127.0.0.1:47822/helper.js" defer></script>`. There is no npm package, so the helper always matches the running Kleron. A Vite plugin wrapper can come later. |
| C7 | **Familiar captures are a new `RequestSource`, `'capture'`, capped at Sidekick.** Page-derived content (selection, element, console) is fenced as data, like P3 event payloads. The prompt counts as owner text because the owner reviews it in the toast before it goes. |
| C8 | **No new card type.** Captures map onto existing `ContextCard` types (§4.4). The source URL goes in card titles and summaries. |
| C9 | **Off by default, Advanced tier.** `capture.enabled` gets `tier: { min: 'advanced' }`. |
| C10 | **The helper widget is vanilla and runs in a shadow DOM.** It runs inside the owner's app, not Kleron's renderer, so Nuxt UI isn't available. It keeps its styles minimal and inside its shadow root so it can't leak into the host page. Everything on the Kleron side (toast, settings) uses Nuxt UI. |

## 4. Design

### 4.1 Flow

```
helper.js (in your app)  ──POST /capture──►  CaptureServer (main)
                                              │ validate token + origin, size cap
                                              ▼
                                   capture:received (IPC → focused window)
                                              ▼
                               useCaptureRouting → UToast with actions
                     ┌───────────────┬───────────────┬──────────────────┐
                Pin & draft      New chat         Send              Hand to Familiar
             add(cards, conv)  createConversation  draft + send     familiar.supervise
             setDraftFor(...)  + add + setDraft                     ({ text, context, contextPins })
```

If the window is hidden (tray or `--hidden`), main raises an OS notification through the same visibility-aware route as Familiar notices. Clicking it focuses Kleron and shows the toast.

### 4.2 Capture server (main)

`src/main/services/CaptureServer.ts` uses Node `http` on `127.0.0.1:<capture.port>`. It starts when `capture.enabled` turns on and stops when it turns off or the app quits. If the port is taken, it calls `notifyError` with the port and an "Open settings" action.

| Route | Auth | Purpose |
|---|---|---|
| `GET /helper.js` | none | Serves the helper bundle. No secrets in it. |
| `POST /capture/pair` | none, `Origin` required | Opens one pending pairing toast per origin. Duplicate requests are ignored while one is pending, and a denied origin is ignored until restart. Returns `202`. The helper polls `GET /capture/pair/<id>` for the token. |
| `POST /capture` | `Authorization: Bearer <token>` | Accepts `CapturePayload`. Responds `202` once the payload is queued for routing. |
| `OPTIONS *` | none | CORS preflight. Passes only for paired origins, plus any origin for `/capture/pair`. |

Rules:

- Bodies are capped at 10 MB, and a bad payload gets `400` with a reason.
- Browser requests must send `Origin`, and it must match the origin the token was issued to.
- CLI requests (§4.6) send no `Origin` and use the CLI token.
- Requiring an `Authorization` header forces a CORS preflight, so a random page can't send a simple-request POST.
- At most 5 captures wait for routing. When a sixth arrives, the oldest is dropped and a notice says so.

### 4.3 Helper widget

The helper is a floating button in a shadow root, bottom-right by default and draggable, with its position remembered per origin. Clicking it opens a popover with:

- **Prompt box.** `Ctrl+Enter` sends. Presets: "Fix this", "Why is this broken?", "Explain this".
- **Attachments.** Chips you can remove before sending:
  - **Selected text.** Read from `window.getSelection()` when the popover opens, or from `selectionStart`/`selectionEnd` inside an `input` or `textarea`. It also records the nearest element.
  - **Pick element.** The cursor becomes a crosshair, the element under it is highlighted, and a click captures it. `Esc` cancels.
  - **Console.** A ring buffer of the last 50 `console.error` / `console.warn` calls plus `window.onerror` and `unhandledrejection` events since the script loaded.
  - **Page.** URL and title, always included.
- **Open in Kleron Preview.** Asks Kleron to open this URL in its Preview panel, where the real picker, CDP screenshots and console readback all work at full quality (§4.5).
- **Destination hint.** Ask (default), current chat, new chat or Familiar. This only preselects the toast action (C1).

Element capture records the DOM path, `outerHTML` (truncated to 20 KB), tag, a short text excerpt and component and source info where the page exposes it (Vue `__vueParentComponent.type.__file`, React fiber `_debugSource`). See open question 2.

### 4.4 Payload to cards

| Payload field | Card | Title |
|---|---|---|
| `selection.text` | `pasted-text` | `Selected text · <host><path>` |
| `selection.element` / `element` | `element-selection` | `<tag.class> · <host><path>` |
| `console[]` | one `insight` card | `Console · N errors, M warnings · <host>` |
| `source` | (none) | Goes into card titles and a one-line preamble on the draft |
| `screenshot` (later) | `image` | `Screenshot · <host>` |

The mapping is one pure function in `src/shared/capture/toCards.ts` and is unit-tested.

### 4.5 Open in Kleron Preview

This is the cheapest useful slice, so it ships first. `POST /capture` with `{ action: 'open-preview', source: { url } }` focuses Kleron and points Preview at the URL, using the existing preview start and navigate path and following the active repo. No cards and no toast: you opened it on purpose from a paired page.

### 4.6 CLI sender (later phase)

`kleron-send` is a tiny Node bin. It reads `userData/capture/cli-token` (mode `0600`, created when capture is enabled) and the port from `userData/capture/endpoint.json`, then posts stdin as a `pasted-text` card.

```
npm test 2>&1 | kleron-send -p "why do these fail?"
```

It uses the same toast and routing. It ships as a script you can add to `PATH` from Settings.

### 4.7 Global hotkey (optional, last)

An optional global hotkey sends text selected in any app as a capture.

| Platform | How | Caveat |
|---|---|---|
| Linux X11 | `globalShortcut` + `clipboard.readText('selection')` | Reads the primary selection directly. |
| Linux Wayland | XDG GlobalShortcuts portal | Support depends on the compositor, and primary selection is unreliable. Falls back to "copy, then press the hotkey" (reads the normal clipboard). |
| macOS | `globalShortcut` + simulated Cmd+C | Needs the Accessibility permission. |
| Windows | `globalShortcut` + simulated Ctrl+C | Restores the clipboard afterwards. |

It has its own key, `capture.hotkey.enabled`, off by default. This phase may land as a bottom-bar widget instead of core.

## 5. Data shapes (draft)

```ts
// src/shared/capture/types.ts
export type CaptureDestination = 'ask' | 'current-chat' | 'new-chat' | 'familiar'

export interface CaptureSource {
  url: string
  origin: string // set by CaptureServer from the request, never trusted from the body
  title?: string
  client: 'helper' | 'cli' | 'hotkey'
}

export interface CaptureElement {
  domPath: string
  tagName: string
  outerHTML: string // truncated to 20 KB by the helper
  textExcerpt?: string
  component?: { name?: string; file?: string; line?: number }
}

export interface CaptureConsoleEntry {
  level: 'error' | 'warn'
  message: string
  stack?: string
  at: number // epoch ms
}

export interface CapturePayload {
  version: 1
  action?: 'capture' | 'open-preview' // default 'capture'
  prompt?: string
  destination?: CaptureDestination // hint only (C1)
  source: CaptureSource
  selection?: { text: string; element?: CaptureElement }
  element?: CaptureElement
  console?: CaptureConsoleEntry[]
  text?: string // CLI / hotkey body
}

// main → renderer
export interface CaptureReceived {
  id: string
  receivedAt: number
  payload: CapturePayload
}

// userData/capture/origins.json
export interface PairedOrigin {
  origin: string
  tokenHash: string // SHA-256; the raw token is only ever held by the helper
  pairedAt: number
  lastUsedAt?: number
}
```

## 6. Settings, palette, tiers

| Key | Type | Default | Tier |
|---|---|---|---|
| `capture.enabled` | boolean | `false` | `{ min: 'advanced' }` (C9) |
| `capture.port` | number | `47822` | `'ungated' // sub-setting of capture.enabled` |
| `capture.hotkey.enabled` | boolean | `false` | `'ungated' // sub-setting of capture.enabled` |
| `capture.hotkey.accelerator` | string | `CommandOrControl+Shift+K` | `'ungated' // sub-setting of capture.hotkey.enabled` |

Each key also gets a control in a settings tab under `src/renderer/src/components/settings/`. That tab lists paired origins with **Revoke** and has a **Copy helper snippet** button.

Command palette:

- **Capture: Copy helper snippet**
- **Capture: Manage paired sites** (opens the settings tab)
- **Capture: Toggle capture server**

## 7. Security model

- **Loopback only.** The server binds `127.0.0.1` only and is never added to `tailscale serve` (C3).
- **Pairing is approved in Kleron (C5).** The toast shows the exact origin, and an approved token works only from that origin.
- **No action without a click (C1).** The worst a rogue page with a stolen token can do is put toasts in front of the owner.
- **Page content is untrusted.** Selection, element and console content is fenced as data in prompts and Familiar requests (C7). Familiar captures are capped at Sidekick.
- **Token storage.** Tokens are stored hashed. Revoke deletes the hash, and that origin's next capture gets `401` and re-pairs.
- **Abuse limits.** Size and queue caps (§4.2), and one pending pairing per origin.
- **Logging.** Pairing, revoke and denied requests are written to `diagnostics.jsonl`. Capture contents are not logged.

## 8. Cards (proposed)

| Card | Scope | Depends on |
|---|---|---|
| CAP-1 | **Shared types and card mapping.** `src/shared/capture/types.ts`, `toCards.ts` with unit tests, settings keys with tiers and the settings tab skeleton. | none |
| CAP-2 | **Capture server and pairing.** `CaptureServer`, the shared pairing module (C4), CORS, caps, the pairing toast, the paired-origins list with Revoke. | CAP-1 |
| CAP-3 | **Routing toast.** `capture:received` IPC, `useCaptureRouting` with Pin & draft, New chat and Send, hidden-window notifications. Built as the shared external-intent bridge (C4). | CAP-2 |
| CAP-4 | **Helper v0: Open in Kleron Preview.** `/helper.js` with the shadow-DOM button, pairing flow and the `open-preview` action (§4.5). | CAP-2 |
| CAP-5 | **Helper v1: prompt and capture.** Prompt box and presets, selected text, element pick, console buffer, destination hint, palette entries. | CAP-3, CAP-4 |
| CAP-6 | **Familiar destination.** `RequestSource 'capture'`, Sidekick cap, fenced context, routed through `supervise` or P3's `openRequest` if it has landed. | CAP-3, WS31-73 (soft) |
| CAP-7 | **CLI sender.** `kleron-send`, CLI token, endpoint file, "Add to PATH" in settings. | CAP-3 |
| CAP-8 | **Global hotkey (optional).** Per-platform selection read (§4.7). | CAP-3 |

## 9. Open questions

1. **Who builds pairing first?** Capture or [[spec-kleron-remote]]. Either way the module lives in one place (C4). Remote's CSRF rule (Origin must equal the gateway origin) can't apply to capture, so the shared module has to take the origin policy as a parameter.
2. **Is the Preview picker's source binding portable?** If it resolves component and file on the page side, the helper reuses it. If it is CDP-only, the helper sends framework hints and Kleron resolves them in main.
3. **Does `element-selection` require the full `PreviewSelection`?** Styles, a11y and box model aren't available from the helper. Either those fields become optional or capture builds a slimmer shape. Check `selectionToContextCard` and its renderer.
4. **Should Kleron remember a default destination per origin** and skip the toast? That weakens C1. It could be allowed for Pin & draft only, never for Send or Familiar.
5. **Screenshots from a real browser.** Leave out of v1 and point to Open in Kleron Preview, or support `getDisplayMedia` opt-in later?
6. **Non-localhost origins** (e.g. an HTTPS staging site). Chrome's Local Network Access prompts before a public origin can call loopback. Allow these with a warning, or only `localhost` / `127.0.0.1` / `*.localhost`?

## 10. Out of scope

- An external MCP wrapper for terminal agents. That is a separate idea and could reuse C4's pairing and the endpoint file.
- Browser extension or native messaging.
- Mobile capture (belongs to [[spec-kleron-remote]]).
- Recording sessions, DOM replay, network capture from a real browser.

## Related

[[spec-familiar-sidekick]] · [[spec-familiar-p3]] · [[spec-kleron-remote]] · [[spec-agent-driven-preview]] · [[spec-experience-modes]]
