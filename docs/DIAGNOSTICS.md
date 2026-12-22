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
| `startup` | main | log opened, with pid, version, packaged flag and Node uptime in `uptimeMs` |
| `perf:startup` | renderer | Main window milestones in milliseconds since navigation. Add each offset to `timeOrigin` (Unix ms) for comparison with main. |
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
| `compaction` | main, renderer | an agent's context compaction (spec-chat-compaction CC10): one entry per `agent:compaction` phase (`started`, `completed`, `failed` at `warn`). `data` holds `tabId`, `conversationId` (chat sessions), `brand`, `stage` (`native` for a harness's own compaction, recorded by main; `detected` for one the renderer inferred from a usage drop, CC9; `requested` for a manual `/compact` main forwarded or refused, CC4, at `warn` when refused, with `focus` saying whether one was given; `checkpoint` for Kleron's own HTTP/Ollama checkpoint compactor, CC5, recorded by main per phase plus `skipped` when a manual compact found nothing to fold, with `fallback` set, at `warn`, when no model answered and the plain digest stood in), `distill` when Distill to Wiki fell back to the plain digest because no model answered, CC8, at `warn` with `checkpoint` saying whether a checkpoint was distilled), `phase`, `trigger`, `preTokens`, `postTokens` and, on failure, `error`. |
| `chat-zone` | renderer | Chat Mode chat-zone role (the chat with the history sidebar). `sync:*` entries fire only when the role moves; the rest record the actions that can move it: `openConversationPanel`, `replaceChatZoneConversation`, `safety-net:re-add`, `group:add` / `group:remove`, `deleteConversation`, `sidebar:*`, `history:gained` / `history:lost`. Every entry carries Dockview's group order in `msg` and `data.groups`. See below. |
| `<family>:refused` (`workspace:refused`, `lsp:refused`, `chat-db:refused`, `secrets:refused`, `fs:refused`) | main | An IPC handler refused internally without the `{ ok: false, error }` shape the central recorder captures (bare `{ ok: false }`, `reason`/`errors` shapes, handler-side drops). Recorded once per cause (folded 60 s) under the channel family's tag, with `data.channel` and ids only. Chat-db drops are writes lost to a dead space. |
| `background-tasks` | renderer | Subagent-run persistence and hydration failures (`convId`, `taskId`, error in `data`). Persist is automatic (never user-initiated), so failures record only, with no toast. |
| `chat:persist` | renderer | A chained chat write found its predecessor had failed (debug; the predecessor's own failure already recorded and toasted). |
| `checks`, `checks:probe` | main | Check-run listener/save/report failures (`checks`, warn) and best-effort report probes that fell back (`checks:probe`, debug, folded). |
| `clipboard` | renderer | Clipboard fallback chain: intermediate tier failures at debug, total failure at error, final read failure at warn. |
| `delegate` | main | Delegate settings reads that failed and fell back to defaults (debug, folded). |
| `familiar`, `squad`, `squad:chat-say` | main | Familiar/squad engine failures (connector decrypt, roster reads, ping/sync/chat-app failures), ids in `data`, repeats folded. |
| `gate:hook-failed`, `gate:hook-script`, `gate:policy`, `gate:shell-refused`, `gate:tool-refused`, `gate:uncovered` | main | Policy-gate telemetry: hook execution failure (error, then the refusal still throws), unreadable hook script (debug), delegate command allow/refuse decisions (`gate:policy`; command text is not recorded, only `subjectChars`), shell/tool refusals, and finished tools with no gate decision. |
| `git:probe`, `worktree:probe` | main | Best-effort git/worktree probes that failed and used their fallback (debug, folded per file + function). |
| `kanban:mirror`, `kanban:recovery` | main | Board mirror/backup recovery: unparseable cards and recovery-path fallbacks fold into one summary per recovery (`kanban:recovery`, filenames capped); mirror counting/snapshot best-efforts at debug. |
| `kickoff:card`, `kickoff:mcp-injection`, `kickoff:wiki` | renderer | Kickoff leftovers after the task started: MCP injection/bind failures (error, plus a toast) and wikilink expansion failures. |
| `layout` | renderer | Layout restore/prune/refusal failures and warnings; ids and errors in `data`. |
| `lsp:lifecycle`, `lsp:log`, `lsp:probe`, `lsp:protocol`, `lsp:restart`, `lsp:transport` | main | Language-server surface: malformed messages dropped (char count only, never the payload), restart failures, lifecycle/log lines at debug, and folded probe drops. |
| `markdown:render` | renderer | Markdown render failures falling back to plaintext (warn, budgeted 10/min; site and error in `data`). |
| `mcp:interaction`, `mcp:library`, `mcp:session`, `mcp:session-bind` | main | MCP surfaces: interaction settings fallbacks (debug), library listing/parse failures, scaffold session events (from `slog`), and session bridge bind failures. |
| `preview:drop`, `preview:insights`, `preview:lifecycle`, `preview:stop-all` | main | Preview best-effort steps that failed (debug, folded, `data.context`), CDP domain enable failures, lifecycle failures (CDP detach/listener, renderer gone, load failures, session-cap enforcement), and stop-all on window close. |
| `repo-switcher` | renderer | Repo switcher background refresh failures (bindings warn, folder git labels debug). |
| `search:probe` | main | Search binary resolution and child-teardown best-efforts (debug, folded). |
| `secrets:backend`, `secrets:decode-failed`, `secrets:encrypt-failed`, `secrets:init-failed`, `secrets:keyring`, `secrets:listener-failed`, `secrets:read-before-init`, `secrets:stale-read`, `secrets:store` | main | Secret-store lifecycle: backend selection (names only), keyring probe and availability changes, read-before-init, stale reads, store/clear, encrypt/decode failures, host init and listener failures. Key names only — never values. |
| `settings:load`, `settings:migrate` | main | Settings file load failures, owner-only tightening failures (folded), schema migration and legacy electron-store migration steps (key names only, never values). |
| `space:claim` | main | Cross-instance project claim registry: unreadable registry (warn), stale lock breaks (warn with age), lock release/break retries (debug, folded). |
| `startup:quit` | main | Best-effort teardown on quit that failed (debug). |
| `store:recover` | main | A JsonFileStore file that could not be read, was not a JSON object (moved aside), or had invalid keys dropped; `data.path`/`data.key`, folded per key. |
| `stream:parse` | main | Stream-json parse/process failures (warn, folded; char counts and event types only, never payload slices) and debug parse chatter. |
| `terminal:probe`, `terminal:spawn` | main | Terminal spawn lifecycle (info/error with ids in `data`) and best-effort resize/interrupt/kill probes (debug, folded). |
| `trackers` | main | Tracker broadcast/fetch/search/connection and ticket-snapshot failures (warn; transient paths fold). |
| `turn:journal` | main | Turn journal drops: events before the first `turn:start` and overflow evictions (debug, folded per agent). |
| `process:child-process-gone` | main | App-level child process exits (GPU/utility/network) via `child-process-gone`: name, type, reason, exitCode, serviceName in `data`. |
| `kanban:update`, `kanban:delete` | main | Card rename stale-file removal failure (warn) and card delete failures (error), with `taskId`/`file` in `data`. |
| `http-agentic:tool-call-parse` | main | Provider could not parse a tool call; the loop retries once with a correction (`provider`/`model` in `data`). |
| `artifact:read-failed` | main | Artifact version reads that threw in a store (debug, folded per artifact + ref; `id`/`ref` in `data`). |
| `squad:artifact-stores`, `squad:library-tags`, `squad:library-stores`, `squad:library-read`, `squad:skip-read`, `squad:pairing-visibility` | main | Familiar library silent fallbacks now recorded: personal artifact store resolution, unparseable tags (debug), store listing, stale-row returns on read failure, skip-state reads in sweep/pump (job runs), and channel-visibility checks that fail open. |
| `git:history-load` | renderer | History panel load failures (inline error surface unchanged; `scope` and error in `data`). |
| `space:persist-failed` | main | Saving the live-spaces set for next launch failed (error). |
| `lsp:forward-failed` | main | tsserver command forwards that failed (`command`, `serverId` in `data`). |
| `chat:auto-title`, `chat:hydration`, `preview:config` | renderer | Auto-title model call failures (old title kept), stream-liveness check failures in hydration (treated as dead, warn), and preview config load failures that reset config. |
| `delegate:manifest` | main | Wiki doc reads that failed while building a delegate manifest (debug; byte count understated). |
| `usage`, `usage:probe` | main | Provider usage polling through the service logger (`usage`, info strings from the legacy logger seam) and fetcher probe fallbacks (debug, folded). |
| `agyacpchat`, `kiroacpsession`, `museacpsession` (per-profile `logTag`) | main | ACP session lifecycle through the default session logger; failure-named events record at warn, the rest at info, with `conversationId` in `data`. |
| `widget-backend`, `widgets`, `widgets:dev-log`, `widgets:dev-sdk` | main | Widget backend lifecycle, quota denials and companion failures; dev-server log/SDK best-efforts at debug. The in-widget SDK (`widgetSdk.ts`) still logs to the widget's own console by design. |
| `window`, `window:probe` | main | Window load failures and best-effort teardown probes (debug, folded). |
| `workspace:load`, `workspace:refused` | main | Workspace file load failures (missing file is silent; unreadable warns) and workspace IPC refusals. |
| `worktree`, `worktree:automation`, `worktree:prune` | main | Card-worktree automations (merge-to-done, discard unbind, in-review release) and stale-binding prune failures; ids in `data`. |

### Reading startup timings

The renderer records cumulative offsets for Vue mount (`mountedMs`), settings,
space restore, layout and wellbeing, visible panel preloading (`prewarmMs`),
shell setup (`shellMs`) and the start of the splash fade (`splashMs`).
Subtract consecutive offsets to measure each phase. Chat initialization
(`chatMs`) overlaps panel preloading. Grid restore (`gridMs`) can finish after
the splash starts fading. A failed chat restore or absent grid has a null
offset. These marks measure application work. Screen presentation can follow later.
For slow frames and tasks use `data.context.firstAt` since the burst report
itself is written after two quiet seconds.

## Logging conventions (for contributors)

The rules for adding log lines, structured records and tags. AGENTS.md points here; read this before adding any logging or a new tag, and add new tags to the namespace list below in the same PR.

`diagnostics.jsonl` is what testers send back. A signal that doesn't reach it might as well not exist, and a flood of lines buries the one that matters.

**Levels.** The main-process console tee (`src/main/diagnostics/mainDiagnostics.ts`) writes `log`/`info`/`warn`/`error` to the file and drops `debug`. So pick the level by whether the line must reach a tester:

| Level | Meaning | Example |
| --- | --- | --- |
| `debug` | Expected noise only, never a failure. Never reaches the file. | Language-server chatter (`LanguageServerSession.ts`, `lsp/transport.ts`) |
| `info` | A state change a tester would want to line up against | `space:open`/`show`/`hide`/`suspend`/`close`, window reload, process spawns |
| `warn` | Degraded but recoverable, or data at risk | A `space:restore` failure, a refused `space:open` |
| `error` | A user action failed | A save, send or checkout the user asked for fails; uncaught exceptions |

Decision (WS26-7): `console.debug` in `src/main` means "fine to lose". Anything that signals a failure or data at risk is `warn` or higher, even when it is noisy. Fix the noise with a budget (below), not by lowering the level.

**Structured record or console line.** Use a structured record when the event needs a tag someone can filter on, or carries data (IDs, counts, reasons):

- main: `getDiagnosticsLog().record({ src: 'main', level, tag, msg, data })` (see `src/main/git/repoHealth.ts`, `recordSpace` in `src/main/ipc/projectHandlers.ts`)
- renderer: `diagEvent(tag, msg, data?, level = 'info')` from `src/renderer/src/diagnostics/install.ts`, which reports over IPC through `src/main/ipc/diagnosticsHandlers.ts` and does nothing when diagnostics is off (see `git:checkout-confirm` in `RepoSwitcher.vue`)

A prefixed `console.*` line is enough for local context that only matters next to other lines, such as `[terminal:spawn]` in `src/main/terminal/TerminalManager.ts`. The tee records it under the `console` tag. Never use a bare unprefixed `console.*`.

**Tag namespace.** Tags are `area:event`, lowercase and hyphenated. Reuse an existing area before adding one, and add new tags to this list in the same PR.

- window: `window:created`, `window:navigation`, `window:did-finish-load`, `window:did-fail-load`, `window:render-process-gone`, `window:unresponsive`, `window:responsive`, `window:preload-error`
- process: `main:stall`, `process:uncaughtException`, `process:unhandledRejection`, `process:agent-oom-kill` (`role`, optional `conversationId`, `unitName`, `memoryLimitBytes`, optional `memoryPeakBytes`), `process:containment-unavailable` (warn, logged once when Linux systemd user manager is unavailable; `reason` in `data`), `startup`, `console`
- spaces: `space:open`, `space:show`, `space:hide`, `space:suspend`, `space:close`, `space:restore`
- browser: `browser:tab-hibernated`, `browser:tab-restored`, `browser:tab-restore-failed`, `browser:popup-blocked` (with `sessionId` and `tabId` in `data`), `browser:a11y-audit` (`sessionId`, `tabId`, `engine`, `count`, `durationMs`), `browser:a11y-audit-failed` (`sessionId`, `tabId`, `error`), `browser:annotate-error` (`sessionId`, optional `backendNodeId`, `error`), `browser:recording-started` (`sessionId`, `recordingId`, `scope`, `fps`, `maxSeconds`), `browser:recording-stopped` (`sessionId`, `recordingId`, `reason`, `frameCount`, `durationMs`, `correlatedEventCount`), `browser:recording-error` (`sessionId`, optional `recordingId`, `error`), `browser:recording-cleanup-failed` (`recordingId`, `error`)
- git and permissions: `git:repo-unreadable`, `git:repo-recovered`, `git:checkout-confirm`, `permission:denied`
- trackers: `[trackers]` prefixed console lines (never log credentials, API tokens, or raw auth headers)
- kanban recovery: `[kanban:recovery]` and `[kanban:mirror]` prefixed console lines (auto-restoring or mirroring locally-excluded board/workstream files across git checkouts and merges; carry `pmRoot`, `restoredBoard`, `restoredWorkstreams`, and `restoredCards` in `data`)
- bug report diagnosis: `[bugReport:diagnosis]` prefixed console lines (workspace preparation and Draft PR creation metadata; carry `issueNumber`, `branch`, `workspacePath`, and `prUrl` in `data`)
- widgets: `[widgets]`, `[widgets:call]`, and `[widget-backend]` prefixed console lines (carry `widgetId` in `data`; covers discovery, trust revocation, dev links, one-click installer, delegate quotas/cancellation, and companion RPC/MCP process lifecycle; crash-loop, transport, and restart-backoff warnings are budgeted via `createRepeatCollapser` / `createReportBudget`)
- chat compaction: `compaction` (main, and renderer for `detected`; IDs, brand, trigger, token counts and stage in `data`)
- chat persistence: `chat:reply-write-failed` (main, writing a streamed turn's reply row from the turn journal failed; `conversationId`, `messageId`, `error` in `data`)
- worktrees: `worktrees:persist-failed` (renderer, when persisting slimmed worktree records to the per-folder store key fails)
- themes: `themes:persist-failed` (main, saving or deleting a theme file failed; `themeId`, `op` in `data`), `themes:load-skipped` (main, invalid or corrupt `*.kleron-theme.json` skipped on list; `file`, `code` in `data`), `themes:import-failed` (main, theme import failed read, size, or schema validation; `code` in `data`), `themes:css-rejected` (main, custom CSS exceeded the 128 KB limit or was invalid; `themeId`, `bytes`, `limit` in `data`), `themes:orphan-tokens` (main, imported theme contained unknown token keys kept as non-fatal orphans; `themeId`, `count` in `data`)
- ipc: `ipc:handler-failed` (a handler threw or rejected, error), `ipc:handler-error` (a handler resolved `{ ok: false, error }`, warn). Both are recorded centrally by the `ipcMain` wrapper in `mainDiagnostics.ts`, once per channel and message per minute with a `repeats` count, so handlers don't log their own failures.
- renderer page: `page:load`, `page:unload`, `window:error`, `window:unhandledrejection`, `vue:error`, `vue:warn`
- renderer layout and perf: `dock:health`, `chat-zone`, `perf:startup`, `perf:startup-span`, `perf:longtask`, `perf:input`, `perf:frame`, `perf:vue`
- dev only: `hmr:update`, `hmr:full-reload`, `hmr:invalidate`, `hmr:ws`, `vite:error`

**Repeats.** Write one line per distinct cause, with a count, not one per call. B0 QA logged 311 error lines in about a second from one cause (dubious ownership).

- State-shaped failures: log once when the failure starts and once when it clears. `src/main/git/repoHealth.ts` is the model (`git:repo-unreadable`, then `git:repo-recovered`), classified by `src/shared/gitHealth.ts`.
- Bursts: rate-limit with `createReportBudget(limit, windowMs)` from `src/shared/diagnostics.ts`, as the perf observers in `install.ts` do.
- Repeats of one cause: fold them with `createRepeatCollapser(windowMs)` from `src/shared/diagnostics.ts`, which reports the first and then a `repeats` count (see the IPC failure recorder in `mainDiagnostics.ts`).
- Classify per `src/shared/errorStrategy.ts`: transient polls use `swallowTransient`, persistent failures use `reportCritical`.

**Swallowed errors.** A `catch {}` or `.catch(() => {})` needs a comment saying why the failure is expected. Without one, it logs.

```ts
// Good: the reason is stated
await fs.unlink(tmp).catch(() => {
  // already gone: a previous run cleaned it up
})
// Good: unexpected, so it is logged with its context
try {
  restore(saved)
} catch (err) {
  console.warn('[space:restore] could not restore live spaces', err)
}
```

Decision (WS26-7): no new lint rule. `no-empty` (with `allowEmptyCatch: false`) already rejects an uncommented `catch {}`. `.catch(() => {})` passes lint because `@typescript-eslint/no-empty-function` allows arrow functions across the repo, and turning that off would also flag every intentional no-op callback. The WS26-8 and WS26-9 audits check these by hand.

**Context.** Failure lines carry the IDs needed to follow them: conversation ID, space id and root, IPC channel, tab ID. Put them in `data`, not interpolated into `msg`, so they stay filterable. The renderer adds window and document context itself.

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
