# Diagnostics log

One append-only JSONL file records what the app did across both processes, so a
renderer failure can be diagnosed by reading a file instead of by asking someone
to open DevTools and paste.

## Where it is

Printed once at startup in the dev terminal:

```
[diag] log file: C:\Users\<you>\AppData\Roaming\Kleron-dev\logs\diagnostics.jsonl
```

Dev builds use the `-dev` userData profile; packaged builds use `Kleron`. The
file rotates at 5 MB into `diagnostics.1.jsonl` and `diagnostics.2.jsonl`.

From the renderer (DevTools console or `renderer_eval`):

```js
await window.__kleronDiag.logPath()      // absolute path
await window.__kleronDiag.dumpMain(100)  // last 100 entries from main's ring
window.__kleronDiag.dump()               // reports this document sent
window.__kleronDiag.health()             // run the dock probe now
```

## Entry shape

```json
{"ts":"2026-09-16T05:38:22.100Z","src":"renderer","wc":1,"level":"error",
 "tag":"dock:health","msg":"dock unhealthy after hmr update: all 6 panel content containers are empty",
 "epoch":"3fa9c1d2","hmr":7,"data":{"reason":"hmr update","before":{...},"after":{...},"reasons":[...]}}
```

| Field | Meaning |
| --- | --- |
| `src` | `main` (Node side), `window` (Electron's view of a BrowserWindow), `renderer` (the page reported it) |
| `wc` | `webContents.id`; popouts have their own |
| `epoch` | random id per document load. A new epoch means a page reload happened. |
| `hmr` | Vite updates the document has absorbed. Every renderer entry carries the generation it happened in. |

## Tags

| Tag | Source | When |
| --- | --- | --- |
| `console` | main / window | any `console.*` call (main tees log/info/warn/error; windows forward info and up). Delegate runs arrive here as `[delegate-runner] {…}` lines: one JSON object per event (`start`, `tool`, `end`, plus `markers-fallback` and `error-event` on some runners), with `brand`, `model`, `jobId` (the id on the job's card) and `ms`. They carry counts, names and paths, never prompt or reply text. |
| `startup` | main | log opened; carries pid, version, packaged flag |
| `process:uncaughtException`, `process:unhandledRejection` | main | Node-side failures |
| `main:stall` | main | the main process was blocked: a 250 ms probe timer fired more than 100 ms late (at most 12 entries a minute). `data.ms` is the delay. When IPC ran in that interval, `data.ipc` holds `calls`, `top` (up to 5 busiest channels with their synchronous time) and `pending` (up to 5 async handlers still open, with their age). |
| `window:created`, `window:navigation`, `window:did-finish-load` | window | page lifecycle. `window:navigation` is the reload marker. |
| `window:render-process-gone`, `window:unresponsive`, `window:did-fail-load`, `window:preload-error` | window | Chromium-level failures that produce no console output on their own |
| `page:load`, `page:unload` | renderer | document mounted / about to go away |
| `vue:error` | renderer | `app.config.errorHandler` — component name, lifecycle hook, stack |
| `vue:warn` | renderer (dev) | `app.config.warnHandler`, deduplicated per document |
| `window:error`, `window:unhandledrejection` | renderer | global handlers |
| `hmr:update` | renderer (dev) | a Vite update: count, js/css split, first 25 module paths |
| `hmr:full-reload` | renderer (dev) | Vite gave up on HMR; `data.path` is the file that forced it |
| `hmr:invalidate`, `hmr:ws`, `vite:error` | renderer (dev) | module invalidation, dev-server socket drops, compile errors |
| `dock:health` | renderer | DOM probe \~0.5 s after each HMR update and 3 s after mount. `error` level when the dock lost panels, its content containers are all empty, or `.panel-host` unmounted. |
| `chat-zone` | renderer | Chat Mode chat-zone role (the chat with the history sidebar). `sync:*` entries fire only when the role moves; the rest record the actions that can move it: `openConversationPanel`, `replaceChatZoneConversation`, `safety-net:re-add`, `group:add` / `group:remove`, `deleteConversation`, `sidebar:*`, `history:gained` / `history:lost`. Every entry carries Dockview's group order in `msg` and `data.groups`. See below. |

## Reading a grey-screen incident

Filter to the window's `wc` and the last `epoch`, then read in order:

1. `hmr:update` — which modules Vite swapped and how many.
2. Any `vue:error` / `window:error` between that and the next entry — the actual
exception, with the component it happened in.
3. `dock:health` — whether the dock is empty, and the before/after counts.
4. A following `window:navigation` means a full reload happened afterwards.

A `dock:health` error with no `vue:error` before it means the failure was
swallowed by a `catch` somewhere; add a `console.error` or a `__kleronDiag.report`  
at the suspect site and reproduce. Stores can also attach live state to every  
probe without being imported by the diagnostics module: 

```ts
window.__kleronDiag?.registerProbe('layout', () => ({
  hasApi: !!dockviewApi.value,
  panels: dockviewApi.value?.panels.length ?? -1,
  restoreGeneration
}))
```

## Reading a chat-zone hand-over

The chat-zone role — the chat that owns the history sidebar and the hidden tab
strip — is recomputed from Dockview's group order, not from screen position.
`chatZoneGroup` in `layout.ts` takes the group of the first chat panel in
`api.panels`, and Dockview builds that list from its group map in creation
order. Nothing on screen shows that order, so every `chat-zone` entry carries it.
The shape of `msg`:

```
sync:onDidAddPanel: zone g-2/9f8e7d6c; order g-2*[terminal,editor,kanban,chat:9f8e7d6c] g-4:edge[explorer] g-7#[chat:0d1e2f3a]
```

`zone` is the group id and (shortened) conversation id the store now treats as
the zone. `order` lists every group in iteration order: `*` marks the active
group, `#` a hidden tab strip (the zone lock), `:edge` a rail; the brackets hold
the group's panel ids. In this example the chat tab just opened in the
right-hand group `g-2` took the role, because `g-2` precedes the recreated
center group `g-7` in the map. `data.groups` has the same thing with full ids.

To follow one incident, filter the file to `"tag":"chat-zone"` and read in order:

1. `deleteConversation` / `onDidRemovePanel` — which conversation went, whether
it was focused, and whether its panel was the zone's (`zoneGone`).
2. `group:remove`, then `safety-net:re-add` or `group:add` — the zone group was
destroyed and a chat was put back. `landedGroup` and its place in `order`
(last, when it is a new group) are the state the next step depends on.
3. The first `sync:*` whose `zone` names a different group — the role moved;
`order` shows why, and the reason after `sync:` names the path.
4. `history:gained` / `history:lost` — which panels showed the change.

```powershell
Select-String -Path "$env:APPDATA\Kleron-dev\logs\diagnostics.jsonl" -Pattern '"tag":"chat-zone"' |
  ForEach-Object { $_.Line | ConvertFrom-Json } |
  Select-Object -Last 40 ts, msg |
  Format-Table -Wrap
```

Packaged builds only write the file when `diagnostics.mode` is `on` (`auto` is
off once packaged), and their profile is `Kleron`, not `Kleron-dev`.

## Terminal echo

The dev terminal gets, in addition to what it already printed:

- `[diag] log file: …` once
- `[renderer:<wc>] …` for every renderer console warning or error, with source and line
- `[renderer:<wc> <tag>] …` for every renderer report at warn/error, plus
`hmr:*`, `page:*` and `dock:health` at info

Renderer `console.log` / `console.info` go to the file only.

## What applies to packaged builds

Everything except the `hmr:*` / `vite:*` tags, which compile to nothing outside
the dev server. Packaged builds have no terminal, so the file is the only place a
renderer crash or an uncaught main exception is recorded at all.

## Main-process debugging

`npm run dev:inspect` starts main with the V8 inspector on port 5858
(`chrome://inspect`). Main and preload are built with source maps, and main
enables them at runtime, so terminal stack traces name `.ts` files.