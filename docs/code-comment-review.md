# Code comment clean-up: status and next steps

27 December 2026. **Review done, ready for the PR.** Delete this file before the PR.

## Where we are

This branch adds three points to the Code Comments rule in `AGENTS.md` (`0d50f6c4f`) and applies the rule to 1,517 files (`cc1b46886`). About 3,300 comments were deleted and 4,000 rewritten, mostly shortened. No app code changed.

| Step                                 | Status                                                                                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rule and clean-up                    | Done                                                                                                                                               |
| Merge of `0-30-0/integration`        | Done on 27 December (`e19115935`), 11 conflicts resolved. Checked again at the end: nothing new to merge (`2c4ce0ab1`)                             |
| Review for lost comments, first pass | Done, 101 of 101 bundles. 057–100 (566 files) raised 24 more comments, listed below                                                                |
| Confirming and restoring the 105     | Done. Each was checked against the original comment and the code, then restored or corrected                                                       |
| Typecheck, lint and tests            | All pass on Node 24: `npm run lint`, `npx electron-vite build`, `npm run typecheck`, and the full Vitest run (8,157 passed, 10 skipped, as before) |

`npm run typecheck` needs a build first, as in CI: without the generated `auto-imports.d.ts` it reports `useToast` and `useOverlay` as missing.

One script changed. `scripts/make-palettes.mjs` still held the old comments in its template, so the next `npm run palettes` would have undone the clean-up in `src/shared/theme/palettes.ts`. The template now writes the short ones. Re-running it also moved the Tailwind version in that file's header from 4.3.3 to 4.3.5, the installed version. The colour values are the same.

## What to do next

**Delete this file and open the PR** once the branch has been reviewed.

The bundles, the decision for each comment and the review brief are only on Stephen's PC, in `docs/plans/code-comments-policy/`. The ids below, such as `F199.6`, refer to them. The smaller points the first pass raised in bundles 000–056 are only there too, so they weren't checked here.

## Lost wording, checked and put back

Line numbers are at `cc1b46886`, so use `git show cc1b46886:<file>` if they have moved.

### Confirmed (4)

- [x] `src/main/adapters/kiro/clientTools.ts:64` (F199.6): "approves one run": `allow_once` now reads as covering repeat runs until the turn ends
- [x] `src/main/familiar/squad/SquadStore.ts:606` (F260.31): "Jobs go first, so the later checks see them gone"; "chat-app refs, except an ask ref not yet settled"
- [x] `src/main/git/gitService.ts:20` (F330.1): "`.env()` replaces `process.env`": the reason the whole environment is copied
- [x] `src/main/adapters/http-agentic/compaction.ts:164` (F164.26): "At least one user turn": a minimum became an exact count

### A constraint or reason was lost (48)

- [x] `scripts/stage-native-prebuilds.cjs:1` (F103.1): per-arch prebuilds conflict in universal macOS merges; on Linux the binary compiled into `build/Release` is kept
- [x] `src/main/adapters/acp/permissions.ts:1` (F117.0): Kleron's own tools skip the card because they carry their own gates (mode, preview grants, question and plan cards)
- [x] `src/main/adapters/codex/session.ts:37` (F141.3): writable git dirs also make `.git/hooks` and `.git/config` writable
- [x] `src/main/adapters/http-agentic/tools/markerVerbTools.ts:1` (F184.0): kept outside `session.ts` so it imports without Electron
- [x] `src/main/adapters/kiro/KiroAcpSession.ts:1` (F186.0): V3 rejects the launch flags and ignores a plain `model` key; every `terminal/create` needs an approval from the permission card
- [x] `src/main/adapters/kiro/KiroAcpSession.ts:36` (F186.1): Auto's no-card edits come from the renderer answering allow-once, after Kleron's policy
- [x] `src/main/adapters/kiro/dialect.ts:1` (F200.0): a call to Kleron's own server must match on both identity and title; F200.1 still says "see the file comment"
- [x] `src/main/adapters/muse/museChat.ts:1` (F213.0): probe result: no mode raised a permission request, so prompting by `onRequest` is unproven; Plan is emulated, not a Muse mode
- [x] `src/main/adapters/perTurnCliSession.ts:1` (F215.0): the parser attaches once and spans turns; never emit a per-turn `agent:complete`
- [x] `src/main/familiar/connectors/render.ts:30` (F244.9): outside text still goes through `escapeText`
- [x] `src/main/familiar/squad/squadHooks.ts:1` (F301.0): hooks belong to the whole repo, so the worktree gets its own through worktree config; the tool gate refuses bypasses but fails open
- [x] `src/main/git/gitConfigGuard.ts:1` (F328.0): Codex can't keep `.git/config` or hooks read-only while it commits; a deleted config file comes back whole
- [x] `src/main/preview/previewGrants.ts:1` (F497.0): MCP-brand CLIs expose no turn boundaries; a grant never persists across an idle gap
- [x] `src/main/preview/previewSettle.ts:1` (F510.0): the quiet probe is internal plumbing, not the gated evaluate tool
- [x] `src/main/services/ClaudeStreamSession.ts:708` (F525.56): the interrupt fallback stays armed while a turn is in flight
- [x] `src/main/services/ProseConfigService.ts:98` (F544.6): no cache, so external edits can't go stale
- [x] `src/main/services/WikiService.ts:1` (F552.0): worktree agents never write the vault into their worktrees
- [x] `src/main/services/checks/verifyFlow.ts:1` (F653.0): every way in is a move into In Review, so `start` is the one entry point
- [x] `src/main/services/claudeStreamFlags.ts:27` (F656.4): new sessions keep the default, so this isn't part of `STREAM_INPUT_FLAGS`
- [x] `src/main/services/decision/DecisionService.ts:1` (F657.0): counting timeouts would keep the breaker open for good; only 4xx usage errors are exempt
- [x] `src/main/services/delegate/agyRunner.ts:205` (F695.15): provider terms allow the unmodified harness only; an in-band executor error must fail the job, not pass as the answer
- [x] `src/main/services/delegate/claudeRunner.ts:124` (F696.7): partial messages feed the idle timer; default headless permissions decline every write
- [x] `src/main/services/delegate/delegateId.ts:1` (F701.1): provider terms: unmodified harness, over ACP, any configured sign-in
- [x] `src/main/services/delegate/shellGate.ts:183` (F727.5): hook wire is camelCase with capitalised args; `conversationId` is the ACP `sessionId`
- [x] `src/main/services/delegate/toolCatalog.ts:155` (F728.15): default headless permissions decline writes; deny beats any allow
- [x] `src/main/services/delegate/toolCatalog.ts:177` (F728.16): Codex reads files through the shell; `/tmp` and `$TMPDIR` are writable by default
- [x] `src/main/services/delegate/toolCatalog.ts:219` (F728.18): streamed output feeds the idle timer; `--force` runs every command and must not be used
- [x] `src/main/services/lsp/catalog.ts:372` (F748.20): Godot 4: plain TCP with `Content-Length` framing, no WebSocket handshake
- [x] `src/main/services/lsp/serverRegistry.ts:1` (F757.0): Volar 3 has no standalone mode and blocks until tsserver answers
- [x] `src/main/services/lsp/serverRegistry.ts:395` (F757.51): neither layer depends on the open project, so the scan can be reused; the cost is per server
- [x] `src/main/services/spaceIcon.ts:1` (F789.0): fixed names so the renderer can't read arbitrary files
- [x] `src/main/services/usage/claudeUsage.ts:1` (F833.0): `claude auth status` keeps the plan saved at sign-in; only plan fields and organization id are used
- [x] `src/main/services/usage/kiroUsage.ts:1` (F836.0): Kleron deliberately never holds Kiro's token
- [x] `src/main/services/widgets/widgetProtocol.ts:82` (F862.12): `index.html` allows any localhost port in `frame-src`, so this cancel matters
- [x] `src/main/services/windowBroadcast.ts:61` (F865.5): the first item after a quiet spell leaves on the next event-loop turn (instant keystroke echo)
- [x] `src/main/window/closeGuard.ts:1` (F906.0): every quit Kleron starts must pass the guard first; `close-ack` is sent only once a prompt shows
- [x] `src/preload/index.ts:80` (F936.9): contextBridge supports nested objects with functions; without context isolation it goes on the DOM global
- [x] `src/renderer/src/App.vue:16` (F941.1): `overflow-x-clip` with `overflow-y-visible` lets bottom-row shadows show
- [x] `src/renderer/src/assets/main.css:612` (F946.32): base layer so utilities win; `outline-style` is never set, so `outline-none` works
- [x] `src/renderer/src/codemirror/completion.ts:54` (F950.8): provider errors are logged and ignored; ghost text never enters the document until accepted
- [x] `src/renderer/src/codemirror/jsonSchemaMarkdown.ts:1` (F958.0): the build swaps this file in, so it isn't dead code
- [x] `src/renderer/src/codemirror/merge.ts:1` (F974.0): "no chunks left" is what `isReviewed` reads
- [x] `src/renderer/src/components/code/DiffTab.vue:155` (F1143.4): `role` keeps the span announced; keyboard users go through the toolbar and palette
- [x] `src/renderer/src/components/hub/HubLogoButton.vue:9` (F1178.1): `:key` restarts the cycle when a new item arrives
- [x] `src/renderer/src/components/hub/SpaceVeil.vue:2` (F1193.0): reuses the splash keyframes in `index.html`
- [x] `src/renderer/src/components/layout/WidgetIframeHost.vue:9` (F1220.0): mounted isn't on the page: Dockview mounts before attaching, hence the ResizeObserver
- [x] `src/renderer/src/components/panels/_shared/panelTabs.ts:1` (F1261.0): `indicator: 'hidden'` keeps the element in the DOM, freeing the pseudo-elements
- [x] `src/renderer/src/components/panels/chat/Chat.vue:2030` (F1266.103): the draft never claims: its state moves into the new conversation

### The new wording could mislead (53)

- [x] `src/main/adapters/acp/chatProfile.ts:256` (F114.49): "it revokes its MCP bridge" no longer says who does the revoking
- [x] `src/main/adapters/acp/events.ts:82` (F115.16): `agent:task-*` lost its `*`
- [x] `src/main/adapters/acp/events.ts:308` (F115.36): `agent:task-*` lost its `*`
- [x] `src/main/adapters/acp/executionPolicy.ts:61` (F116.4): this check runs before the user has answered; the command itself is approved on the card
- [x] `src/main/adapters/http-agentic/usage.ts:17` (F185.3): all `turn*` fields are whole-turn totals
- [x] `src/main/adapters/markerFallbackParser.ts:127` (F204.7): a directive is carried over only if the rest of the buffer could still be one
- [x] `src/main/familiar/squad/__tests__/readOnlyFamiliar.test.ts:8` (F272.0): "reads, writes wiki docs" became "reads and writes wiki docs"
- [x] `src/main/familiar/squad/handBacks.ts:1` (F291.0): a merge needs no ask
- [x] `src/main/familiar/squad/hardLines.ts:1` (F292.0): also refuses force pushes, deletes and pushes that skip or rewire the hook
- [x] `src/main/ipc/typedIpc.ts:4` (F390.0): "every channel" is too broad: some preview channels register directly
- [x] `src/main/kleron-tools/core.ts:57` (F428.8): only a pending interaction throws the busy error; timeout and cancel throw something else
- [x] `src/main/kleron-tools/delegate.ts:24` (F429.2): the session's cwd is the confinement boundary
- [x] `src/main/kleron-tools/hub.ts:1` (F434.0): "never Familiar" now reads as "Familiar chats never get these"
- [x] `src/main/kleron-tools/workspace.ts:36` (F447.1): the subject ("general tools") is gone, so it reads as describing the helper below
- [x] `src/main/platform/executable.ts:96` (F459.14): the lookup resolves to null, not the PATH
- [x] `src/main/preview/previewScreenshot.ts:1` (F507.0): fullPage falls back to the retained frame too
- [x] `src/main/services/ClaudeStreamSession.ts:136` (F525.18): no longer names the delegator guidance or when it is injected
- [x] `src/main/services/WorkstreamService.ts:1` (F556.0): "never an agent cwd"
- [x] `src/main/services/__tests__/ClaudeStreamSession.interrupt.test.ts:268` (F568.6): a late closer would close the newer message's bubble
- [x] `src/main/services/artifacts/ArtifactStoreService.ts:380` (F626.31): equal apart from the timestamp
- [x] `src/main/services/artifacts/ArtifactViewService.ts:214` (F627.22): `window.open` would create a window outside these guards
- [x] `src/main/services/artifacts/artifactNetworkPolicy.ts:1` (F631.0): other non-web schemes are refused as well
- [x] `src/main/services/chatDbRouting.ts:71` (F638.10): covers hidden spaces and other workspace folders
- [x] `src/main/services/claudeStreamFlags.ts:11` (F656.1): resume does use an initialize handshake
- [x] `src/main/services/claudeStreamFlags.ts:21` (F656.3): the flag is always passed
- [x] `src/main/services/linuxPasswordStore.ts:1` (F745.0): no longer says this controls `safeStorage` encryption
- [x] `src/main/services/lsp/serverRegistry.ts:83` (F757.14): checked before announcing a missing binary too
- [x] `src/main/services/streamParser/BackgroundTaskTracker.ts:49` (F802.6): resumed messages keep the original spawning id
- [x] `src/main/services/streamParser/BackgroundTaskTracker.ts:191` (F802.18): no `task_id` exists yet, so the row would never be cleared
- [x] `src/main/services/toolGate.ts:22` (F807.1): "only" moved, which changes the claim
- [x] `src/main/services/usage/__tests__/ProviderUsageService.test.ts:491` (F825.24): "vendor CLIs answer" is wrong for Codex
- [x] `src/main/services/widgets/pathConfine.ts:16` (F854.2): `root` is trusted as-is
- [x] `src/main/services/widgets/widgetHash.ts:1` (F859.0): what was hashed is exactly what can be served
- [x] `src/main/services/widgets/widgetInstaller.ts:110` (F860.7): the output cap guards against zip bombs, not entry count
- [x] `src/main/services/widgets/widgetProtocol.ts:223` (F862.24): custom pages include the SDK script themselves
- [x] `src/main/util/pathConfinement.ts:25` (F891.3): writing through a dangling link creates its target
- [x] `src/main/window/failedLoad.ts:8` (F908.1): a predicate now reads as if it does the reload
- [x] `src/renderer/src/__tests__/bundledIcons.test.ts:16` (F942.0): two separate reasons were merged with a "because"
- [x] `src/renderer/src/codemirror/lsp/clickToDefinition.ts:1` (F965.0): returns true so CodeMirror doesn't move the caret
- [x] `src/renderer/src/codemirror/lsp/client.ts:263` (F966.23): hover text comes from project files, so it is untrusted
- [x] `src/renderer/src/codemirror/lsp/protocol.ts:175` (F972.35): `#{…}` counts as a field as well
- [x] `src/renderer/src/components/chat/ChatMessageList.vue:38` (F1043.0): opening a thread is never one long mount
- [x] `src/renderer/src/components/chat/SubagentHeaderMeta.vue:49` (F1079.1): don't call the composable again here
- [x] `src/renderer/src/components/code/CodeTab.vue:125` (F1142.5): the hang was in the previous editor engine
- [x] `src/renderer/src/components/code/DiffTab.vue:112` (F1143.0): UButton is mounted imperatively, not DiffTab
- [x] `src/renderer/src/components/hub/HubGlyph.vue:2` (F1177.0): the core is the Hub and the frame is the spaces
- [x] `src/renderer/src/components/layout/PanelHost.vue:362` (F1211.21): re-adding mid-rebuild would corrupt the clear
- [x] `src/renderer/src/components/layout/PanelHost.vue:974` (F1211.58): active tabs always show the close button
- [x] `src/renderer/src/components/panels/MediaPanel.vue:459` (F1242.21): `requestFullscreen()` never resolves; the new text may say it does
- [x] `src/renderer/src/components/panels/chat/Chat.vue:1748` (F1266.82): the process still counts as alive during a graceful kill
- [x] `src/renderer/src/components/panels/chat/Chat.vue:1908` (F1266.96): submits twice because the component forces `type="submit"`
- [x] `src/renderer/src/components/panels/kanban/KanbanColumn.vue:565` (F1299.21): a scoped workstream is always assigned, whatever the setting
- [x] `src/renderer/src/components/settings/theme/TokenEditorRow.vue:185` (F1436.3): provenance is derived, not stored

### Found in bundles 057–100 (24)

Paths only, since these were fixed as they were found.

- [x] `src/shared/adapters/claude.ts`: its native interaction tools are why no parity tools are registered
- [x] `src/shared/adapters/codex.ts`: the tool names Codex uses on the `PreToolUse` wire
- [x] `src/shared/adapters/types.ts`: the hook files are removed, not the folder
- [x] `src/shared/agents/runActivity.ts`: why only Codex results count, and why `web_search` doesn't
- [x] `src/shared/delegate/route.ts`: why `read-digest` has no floor
- [x] `src/shared/errorStrategy.ts`: what makes a write critical
- [x] `src/shared/familiar/squad.ts`: `claimed`, `picked` and `cancelled` route states
- [x] `src/shared/ipc/contract.ts`: args are what crosses the wire
- [x] `src/shared/projectModel.ts`: projects can't declare their own types
- [x] `src/shared/shortcuts.ts`: why `raw_ctrl` exists
- [x] `src/shared/theme/palettes.ts`: the template that writes it, see above
- [x] `src/shared/theme/__tests__/resolve.test.ts`: "Warn rather than block" had lost its subject
- [x] `src/shared/widgetPolicy.ts`: `requested` doesn't default to `cheap`
- [x] `src/renderer/src/components/shared/IconButton.vue`: bind `tooltip` to a hover flag where the button repeats
- [x] `src/renderer/src/composables/commands/useEditorCommands.ts`: menu ids stop duplicate palette entries
- [x] `src/renderer/src/composables/spaceVeil.ts`: keep it free of Pinia and `.vue` imports
- [x] `src/renderer/src/composables/useChatScroll.ts`: returning near the bottom sticks again
- [x] `src/renderer/src/composables/useChatSend.ts`: two facts about resume were joined by a wrong "so"
- [x] `src/renderer/src/composables/useCommandPaletteShortcuts.ts`: the main window calls it inline to keep the order
- [x] `src/renderer/src/stores/chat/permissions.ts`: the decision must be recorded before the permission resolves
- [x] `src/renderer/src/stores/layoutStorage.ts`: what the snapshot and preset-state keys hold
- [x] `src/renderer/src/theme/bridge.css`: why the tab tokens sit on `:root`
- [x] `src/renderer/src/utils/freezeVueRoots.ts`: a component mounted while frozen isn't paused
- [x] `src/renderer/src/utils/proseRichBlocks.ts`: no space just inside either `$`
