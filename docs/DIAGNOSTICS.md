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

| Field   | Meaning |
| ------- | ------- |
| `src`   | `main` (Node side), `window` (Electron's view of a BrowserWindow), `renderer` (the page reported it) |
| `wc`    | `webContents.id`; popouts have their own |
| `epoch` | random id per document load. A new epoch means a page reload happened. |
| `hmr`   | Vite updates the document has absorbed. Every renderer entry carries the generation it happened in. |

## Tags

| Tag | Source | When |
| --- | --- | --- |
| `console` | main / window | any `console.*` call (main tees log/info/warn/error; windows forward info and up) |
| `startup` | main | log opened; carries pid, version, packaged flag |
| `process:uncaughtException`, `process:unhandledRejection` | main | Node-side failures |
| `window:created`, `window:navigation`, `window:did-finish-load` | window | page lifecycle. `window:navigation` is the reload marker. |
| `window:render-process-gone`, `window:unresponsive`, `window:did-fail-load`, `window:preload-error` | window | Chromium-level failures that produce no console output on their own |
| `page:load`, `page:unload` | renderer | document mounted / about to go away |
| `vue:error` | renderer | `app.config.errorHandler` — component name, lifecycle hook, stack |
| `vue:warn` | renderer (dev) | `app.config.warnHandler`, deduplicated per document |
| `window:error`, `window:unhandledrejection` | renderer | global handlers |
| `hmr:update` | renderer (dev) | a Vite update: count, js/css split, first 25 module paths |
| `hmr:full-reload` | renderer (dev) | Vite gave up on HMR; `data.path` is the file that forced it |
| `hmr:invalidate`, `hmr:ws`, `vite:error` | renderer (dev) | module invalidation, dev-server socket drops, compile errors |
| `dock:health` | renderer | DOM probe ~0.5 s after each HMR update and 3 s after mount. `error` level when the dock lost panels, its content containers are all empty, or `.panel-host` unmounted. |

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
