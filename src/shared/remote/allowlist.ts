/**
 * What a paired remote device may reach — spec-kleron-remote D15.
 *
 * The remote client runs the real renderer against a shimmed `window.api`
 * (D6, §3.3), so `POST /rpc` could otherwise reach all ~390 invoke channels,
 * `fs:*` writes, `terminal:*`, `git:*` and the settings writer included. This
 * module is the boundary that stops it, and it is **default deny**: a channel
 * absent from the sets below is refused, so a channel added to the contract is
 * never remotely reachable until someone puts it here on purpose.
 *
 * `src/shared/remote/__tests__/allowlist.test.ts` pins this:
 * - every entry must exist in the contract (no stale or mistyped channels);
 * - the full allowed set is asserted against a literal list, so widening it
 *   takes a deliberate test edit as well as a change here;
 * - the dangerous families are asserted unreachable by prefix, so a new
 *   `fs:*` or `terminal:*` channel cannot slip in.
 *
 * The scope split follows D10. `read` can see chats, Familiars and the wiki.
 * `control` adds sending, interrupting and answering — the things that can
 * start an agent turn, which can run code on the desktop (§4).
 */
import type { IpcEventChannel, IpcInvokeChannel, IpcSendChannel } from '../ipc/contract'
import type { RemoteScope } from './types'

/**
 * Reads. Safe for a `read` device, and inherited by `control`.
 *
 * `settings:getAll` is here because every renderer component reads the settings
 * store, so the client cannot boot without it. Settings do hold API tokens, but
 * the gateway needs no redaction of its own: it calls the same `settings:getAll`
 * handler the desktop does, and that handler already blanks every
 * `SECRET_SETTING_KEYS` entry through `redactSecrets`
 * (`src/main/ipc/settingsHandlers.ts:17`), as `settings:changed` does on the
 * event path (`:46`). The gateway must therefore keep going through the IPC
 * handlers rather than reading `settingsService.getAll()` directly — reading the
 * service would hand a phone every token on the machine. The test pins this.
 */
export const REMOTE_READ_INVOKE = [
  // Boot: the settings store, and the agent availability the picker reads.
  'settings:getAll',
  'settings:getOverrideKeys',
  'capabilities:detect',
  // Chat transcripts.
  'chat:listConversations',
  'chat:listConversationSummaries',
  'chat:getConversation',
  'chat:getMessages',
  'chat:searchMessages',
  'chat:listGroups',
  'chat:listAgentRuns',
  'chat:listSubagentRuns',
  'chat:countSubagentRuns',
  // A running turn: whether one is live, and under which agent.
  'claudeStream:isAlive',
  // A read despite the name: it asks whether a lazily-resuming brand's session
  // turned out to be gone. `useChatSend` awaits it with no catch after a start,
  // so a 403 here threw *after* the agent had already spawned — the composer
  // reported a failure and a retry spawned a second one (review).
  'claudeStream:lostResume',
  'claudeStream:getAgent',
  // The delegate tasks a conversation has running. `backgroundTasks` awaits it
  // beside `chat:listSubagentRuns` in one `Promise.all`, so a refusal here takes
  // the whole hydration of that conversation's background work with it.
  'claudeStream:delegateTasks',
  'claudeStream:getActiveTurn',
  // Familiars: the roster, the feed, open asks, a job's detail.
  'squad:roster',
  'squad:status',
  'squad:summary',
  'squad:list',
  'squad:asks',
  'squad:job',
  'squad:jobs',
  'squad:board',
  'squad:list-parked',
  // The wiki, read only (D10).
  'wiki:list',
  'wiki:read',
  'wiki:search',
  'wiki:resolveLink',
  'wiki:getBacklinks',
  'wiki:getIndex',
  // Model catalogues, for the agent picker.
  'httpAgentic:listModels',
  'ollama:listModels',
  'antigravity:listModels',
  'kiro:listModels',
  // Usage, for the HUD.
  'usage:get',
  'usage:getAll',
  // Which spaces exist and which are open (§3.8, R1-7). Two channels because
  // they answer different halves: the registry has the names, the live set has
  // the ids and which one the desktop is showing. A read device needs both to
  // address a space at all — every `/rpc` call names one.
  'spaces:list',
  'space:list'
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Mutations. `control` only.
 *
 * Deliberately absent, per D10 and §3.3:
 * - `claudeStream:setPermissionMode` — a phone must never raise a chat's
 *   permission mode. This is the single most important omission here.
 * - `chat:deleteConversation`, `chat:deleteMessage`, `chat:pruneConversations`
 *   — destructive, and nothing on the phone needs them.
 * - `settings:set` and friends — "change settings" is explicitly out (D10).
 * - `squad:take-over`, `squad:cancel-job` — these hand a job to the desktop UI
 *   or bin it; both want the desk.
 * - `chat:recordCompaction` (0.30.0) — it is `compaction_count + 1`, not a
 *   recount, so a phone that watched a desktop compact would double the badge.
 *   The client answers it locally with `null`, which `appendCompactionDivider`
 *   reads through `if (count != null)`; a refusal here would be a toast per
 *   compaction (R1-10, round 25). ~~A phone never reaches it in any case: the
 *   divider is `role: 'system'` and the `chat:addMessage` guard refuses that.~~
 *   It reaches it now: R1-10 moved the *reply*'s write into main and the client
 *   answers its own `system` row rather than having it refused, so the divider
 *   write no longer fails and no longer stops the count. The divider itself,
 *   and the count, stay the renderer's — losing a divider loses no transcript
 *   content.
 * - `chat:compact`, `chat:distillToWiki` (0.30.0) — a manual compaction
 *   rewrites a thread's context and a distill writes the wiki; both are desk
 *   work, and `wiki:` writes are denied anyway.
 * - `chat:updateCompactionCheckpoint` (0.30.0) — edits a checkpoint summary
 *   the phone has no editor for.
 */
export const REMOTE_CONTROL_INVOKE = [
  // Send to a chat, and start one.
  'chat:createConversation',
  'chat:addMessage',
  'chat:updateConversation',
  'claudeStream:start',
  'claudeStream:sendUser',
  'claudeStream:interrupt',
  'claudeStream:end',
  // Answer a permission prompt (§3.3).
  'claudeStream:respondToPermission',
  // Part of sending a message, not a thing of its own: the send path asks for it
  // when the brand or model changed, and `requestHandoffContext` toasts on a
  // refusal. A device that may start a turn may build the context for it.
  'chat:buildHandoffContext',
  // Answer a Familiar: Needs you, routing, and a stuck job's ways out.
  'squad:act-ask',
  'squad:act-asks',
  'squad:answer-route',
  'squad:retry-job',
  'squad:stuck-to-todo',
  'squad:stop-job',
  'squad:pause',
  // Open a space that is not live yet (§3.8, R1-7). It opens *hidden*:
  // `openSpaceInMain` never makes a space visible, so a phone cannot move what
  // the desktop is showing. Its sibling lifecycle channels stay denied —
  // `space:show` would, `space:hide`/`suspend`/`close` would stop work the
  // person has running at their desk.
  'space:open'
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Fire-and-forget `send` channels. **Empty, and that is the R0 answer.**
 *
 * It held `diag:report` until the review asked why that one write had no
 * argument guard. It turned out not to work at all: `registerDiagnosticsHandlers`
 * records a report as `src: 'renderer'` with `event.sender.id`, and the gateway
 * dispatches without a window, so the eventless proxy in `typedIpc.ts` throws
 * on `.sender`. A phone's report could never have reached the file, and had it
 * reached it, it would have been stamped as the desktop's own.
 *
 * Reporting a phone's failures into the desktop's log is still worth having,
 * but it needs a channel that takes the device as data rather than inferring it
 * from a window — which is a design, not a line in a list. Until then the
 * client keeps its diagnostics local (`src/remote/src/shim/sync.ts`).
 *
 * `squad:deliver-reply` and `squad:mirror-reply` would be deliberately absent
 * in any case: they answer a request main makes *of the desktop renderer*, and
 * a phone answering them would race the desktop for the same job.
 */
export const REMOTE_SEND = [] as const satisfies readonly IpcSendChannel[]

/**
 * Main → renderer pushes forwarded over SSE (D8). Everything the chat and
 * Familiar surfaces need to stay live, and nothing else: no `terminal:data`,
 * no `fs:changed`, no `preview:*`, no `widgets:*`.
 *
 * `settings:changed` is forwarded with the same redaction as `settings:getAll`.
 */
export const REMOTE_EVENTS = [
  // A running turn.
  'parser:event',
  'parser:cost',
  'parser:handoff',
  'stream:idle-end',
  // The board. D8 named this one and the allowlist left it out, which would
  // have left a phone able to move a card and never hear that anyone else had.
  'kanban:changed',
  // Chat and Familiar state.
  'chat:groups-changed',
  'squad:changed',
  'squad:thread-line',
  'familiar:changed',
  'checks:verify-chat',
  // Shell state the renderer's stores watch.
  'settings:changed',
  'model:changed',
  'usage:update',
  'wiki:changed'
] as const satisfies readonly IpcEventChannel[]

/**
 * Channel families that must never be reachable, asserted by prefix in the
 * test so a newly added channel in one of them cannot slip through. This is
 * documentation plus a tripwire — the default-deny sets above already refuse
 * them, since nothing here appears in those sets.
 */
export const REMOTE_DENIED_PREFIXES = [
  'fs:',
  'terminal:',
  'git:',
  'worktree:',
  'secrets:',
  'store:',
  'dialog:',
  'shell:',
  'clipboard:',
  'preview:',
  'preview-config:',
  'widgets:',
  'space:',
  'spaces:',
  'workspace:',
  'project:',
  'popout:',
  'lsp:',
  'formatter:',
  'theme:',
  // 0.30.0's custom theme files: a save, a delete, an import/export through a
  // file dialog, and one that opens CSS in the desktop's editor. `themes:list`
  // is a read a phone could use to wear a custom theme (R1-11) — until that
  // card lands the whole family stays denied, so the tripwire covers it.
  'themes:',
  'storage:',
  'bugReport:',
  'kleronMcp:',
  'contextMenu:',
  'screenshot:',
  'attachments:',
  'editor:'
] as const

/**
 * The channels allowed *despite* their family's prefix, each on purpose.
 *
 * `space:`/`spaces:` is a denied family with three members a phone needs
 * (R1-7): the rest of it shows, hides, suspends and closes spaces, or writes
 * the registry. Listing the exceptions rather than dropping the prefix keeps
 * the tripwire: a `space:` channel added to the contract later is still denied,
 * and widening takes an edit here *and* in the test's literal set.
 */
export const REMOTE_PREFIX_EXCEPTIONS = ['spaces:list', 'space:list', 'space:open'] as const

/**
 * The channels a device may call **without naming a live space** (§3.8, R1-9).
 *
 * Every other call carries `X-Kleron-Space` and is refused when the space is
 * not open, which is the whole of §3.8. These are the exception because they
 * are *about* spaces rather than inside one: a desktop sitting on the Hub has
 * no live space, and without them a phone could not even see what there is to
 * open — R1-7 would let it wake a space only once one was already awake.
 * `settings:getAll` joins them so the space screen still wears the desktop's
 * theme (D14) on a desktop with nothing open.
 *
 * Safe because none of them reads the workspace: two list the registry and the
 * live set, `space:open` is bounded by `knownSpacePaths` and opens hidden, and
 * settings are app-global (`settingsService`, no project file). They run
 * outside `runInSpace`, so nothing resolves against a space at all.
 */
export const REMOTE_SPACE_FREE_INVOKE = [
  'spaces:list',
  'space:list',
  'space:open',
  'settings:getAll'
] as const

const SPACE_FREE = new Set<string>(REMOTE_SPACE_FREE_INVOKE)

/** Whether `channel` may be called without naming a live space (§3.8, R1-9). */
export function remoteNeedsSpace(channel: string): boolean {
  return !SPACE_FREE.has(channel)
}

const READ_INVOKE = new Set<string>(REMOTE_READ_INVOKE)
const CONTROL_INVOKE = new Set<string>(REMOTE_CONTROL_INVOKE)
const SEND = new Set<string>(REMOTE_SEND)
const EVENTS = new Set<string>(REMOTE_EVENTS)

/** Whether `scope` may `invoke` `channel`. Default deny. */
export function remoteInvokeAllowed(scope: RemoteScope, channel: string): boolean {
  if (READ_INVOKE.has(channel)) return true
  return scope === 'control' && CONTROL_INVOKE.has(channel)
}

/**
 * Whether `scope` may `send` on `channel`. Default deny, and with an empty
 * {@link REMOTE_SEND} that is every channel — a device makes no
 * fire-and-forget calls in R0.
 *
 * `scope` is accepted and ignored. The parameter stays so callers treat invoke
 * and send alike, and so narrowing a send by scope later doesn't change every
 * call site.
 */
export function remoteSendAllowed(_scope: RemoteScope, channel: string): boolean {
  return SEND.has(channel)
}

/** Whether `channel` is forwarded to devices over SSE. Default deny. */
export function remoteEventAllowed(channel: string): boolean {
  return EVENTS.has(channel)
}
