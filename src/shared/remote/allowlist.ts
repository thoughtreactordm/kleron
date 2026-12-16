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
import type { SettingsSchema } from '../settings/types'
import type { RemoteScope } from './types'

/**
 * Reads. Safe for a `read` device, and inherited by `control`.
 *
 * `settings:getAll` is here because every renderer component reads the settings
 * store, so the client cannot boot without it — but settings hold API tokens,
 * so the gateway redacts {@link REMOTE_REDACTED_SETTINGS} before it answers.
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
  'claudeStream:getAgent',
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
  'usage:getAll'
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
  // Answer a Familiar: Needs you, routing, and a stuck job's ways out.
  'squad:act-ask',
  'squad:act-asks',
  'squad:answer-route',
  'squad:retry-job',
  'squad:stuck-to-todo',
  'squad:stop-job',
  'squad:pause'
] as const satisfies readonly IpcInvokeChannel[]

/**
 * Fire-and-forget `send` channels. Only diagnostics: the client reports its own
 * errors into the same `diagnostics.jsonl` the desktop writes, which is what
 * makes a remote failure debuggable at all.
 *
 * `squad:deliver-reply` and `squad:mirror-reply` are deliberately absent: they
 * answer a request main makes *of the desktop renderer*, and a phone answering
 * them would race the desktop for the same job.
 */
export const REMOTE_SEND = ['diag:report'] as const satisfies readonly IpcSendChannel[]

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
 * Settings keys the gateway blanks before sending settings to a device, in
 * `settings:getAll` and in the `settings:changed` event alike.
 *
 * These are credentials that live in plain `settings.json` rather than in
 * `SecretsService`, so without this a paired phone could read every API token
 * on the machine. The client never needs any of them: it makes no outbound
 * calls of its own, main does.
 */
export const REMOTE_REDACTED_SETTINGS = [
  'trackers.jira.token',
  'trackers.github.token',
  'trackers.linear.apiKey',
  'openrouter.apiKey',
  'anthropic.apiKey',
  'vercelGateway.apiKey',
  'typesafe.apiKey',
  'antigravity.geminiApiKey',
  'notifications.ntfy.token',
  'familiar.connector.discord.token'
] as const satisfies readonly (keyof SettingsSchema)[]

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
  'storage:',
  'bugReport:',
  'kleronMcp:',
  'contextMenu:',
  'screenshot:',
  'attachments:',
  'editor:'
] as const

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
 * Whether `scope` may `send` on `channel`. Default deny.
 *
 * `scope` is accepted and ignored: the only send is diagnostics, and a `read`
 * device must be able to report its own failures too. The parameter stays so
 * callers treat invoke and send alike, and so narrowing a send by scope later
 * doesn't change every call site.
 */
export function remoteSendAllowed(_scope: RemoteScope, channel: string): boolean {
  return SEND.has(channel)
}

/** Whether `channel` is forwarded to devices over SSE. Default deny. */
export function remoteEventAllowed(channel: string): boolean {
  return EVENTS.has(channel)
}

/**
 * A copy of `settings` with {@link REMOTE_REDACTED_SETTINGS} blanked. Returns a
 * new object; the caller's own settings are untouched.
 */
export function redactSettingsForRemote(settings: SettingsSchema): SettingsSchema {
  const copy = { ...settings }
  for (const key of REMOTE_REDACTED_SETTINGS) {
    // Every redacted key is a string setting, so '' keeps the schema's shape.
    if (typeof copy[key] === 'string') (copy as Record<string, unknown>)[key] = ''
  }
  return copy
}
