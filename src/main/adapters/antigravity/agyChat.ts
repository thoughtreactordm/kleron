/**
 * Antigravity chat over `agy acp`: Kleron spawns the unmodified binary as an ACP client. agy owns
 * the Google sign-in, so Kleron never sees a token. `--override_user_agent_name` is never passed,
 * so Google sees Kleron honestly. Electron-free; agySession.ts wires the app's deps.
 */
import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import { agyMcpTool } from '../../../shared/adapters/antigravity'
import { extractChecklistSnapshot } from '../../../shared/chat/checklist'
import type { ToolGate } from '../../../shared/permissions'
import {
  spawnAcpProcess,
  type AcpExit,
  type AcpProcess,
  type AcpSpawnOptions
} from '../acp/acpProcess'
import { AcpChatSession, AcpLinkError } from '../acp/AcpChatSession'
import type {
  AcpChatProfile,
  AcpConfig,
  AcpSessionDeps,
  AcpStartOpts,
  AcpWanted
} from '../acp/chatProfile'
import type { AcpEventContext, AcpEventDialect, AcpToolCall } from '../acp/events'
import type { AcpPermissionDialect, AcpPermissionMeta } from '../acp/permissions'
import {
  AGY_ACP_ARGV,
  AGY_COMMAND,
  AGY_NOT_INSTALLED_REMEDY,
  AGY_SIGN_IN_REMEDY,
  agyAuthenticate,
  agySpawnEnv,
  agySubscriptionTier,
  describeAgyExecutorError,
  describeAgySessionError,
  isAgyExecutorError,
  isAgySignInFailure,
  type AgySignIn,
  type AgyTier
} from './agyAcp'

/**
 * Why a Familiar's run (a gated session) won't start on agy's Google sign-in: the subscription's
 * terms don't allow unattended work.
 */
export const AGY_FAMILIAR_SUBSCRIPTION_REFUSAL =
  "Antigravity is signed in with your Google subscription, and a Familiar can't run on it: " +
  "the subscription's terms don't allow unattended work. Choose a Gemini API key or Vertex in " +
  'Settings → Providers → Antigravity, or give this Familiar another agent.'

/**
 * An `agy acp` child, with the sign-in it was spawned for and, when its chat
 * hook couldn't be placed, why (warned about once the session opens).
 */
export type AgyProcess = AcpProcess & { signIn: AgySignIn; editHookIssue?: string }

/** The chat's `PreToolUse` hook for one process: env for `agy acp`, closed when it exits. */
export interface AgyEditHook {
  env: Record<string, string>
  close(): Promise<void>
}

/** agy's built-in tool names → Kleron's canonical tool names (matches toolPartUi.ts). */
const AGY_CANONICAL_TOOLS: Record<string, string> = {
  read_file: 'Read',
  view_file: 'Read',
  write_file: 'Write',
  edit_file: 'Edit',
  replace_file_content: 'Edit',
  multi_replace_file_content: 'Edit',
  run_command: 'Bash',
  grep_search: 'Grep',
  find_by_name: 'Glob',
  list_dir: 'LS',
  search_web: 'WebSearch',
  read_url_content: 'WebFetch',
  invoke_subagent: 'Agent',
  update_steps: 'TodoWrite',
  // Kleron's question card. agy ends its turn on the call and reads the answer from the next
  // prompt; agySession raises the card (raiseTurnQuestion).
  ask_question: 'AskUserQuestion'
}

/**
 * agy's `ask_question` args → the `questions` shape Kleron's card reads.
 * Live capture (agy 1.6.0, `login-ask-question.ndjson`):
 * `{ questions: [{ question, options: string[], is_multi_select }] }`.
 */
export function agyQuestionsInput(input: Record<string, unknown>): Record<string, unknown> {
  const raw = Array.isArray(input.questions) ? input.questions : []
  const questions = raw.flatMap((q) => {
    if (!q || typeof q !== 'object') return []
    const { question, options, is_multi_select: multi } = q as Record<string, unknown>
    if (typeof question !== 'string' || !question.trim()) return []
    const labels = (Array.isArray(options) ? options : []).flatMap((o) =>
      typeof o === 'string' && o.trim()
        ? [{ label: o }]
        : o && typeof o === 'object' && typeof (o as { label?: unknown }).label === 'string'
          ? [{ label: (o as { label: string }).label }]
          : []
    )
    return [{ question, options: labels, multiSelect: multi === true }]
  })
  return { questions }
}

/**
 * agy's `update_steps` args → canonical `TodoWrite` `{ todos }` shape
 * (`{ steps: [{ title, status }] }` → `{ todos: [{ content, status }] }`).
 */
export function agyTodosInput(input: Record<string, unknown>): Record<string, unknown> {
  const items = extractChecklistSnapshot(input)
  if (items === null) return { ...input }
  return {
    todos: items.map((item) => ({
      content: item.subject,
      status: item.status,
      ...(item.activeForm ? { activeForm: item.activeForm } : {})
    }))
  }
}

/** agy's argument names → the ones the shared normalizer and renderer read. */
const INPUT_KEYS: Record<string, string> = {
  Path: 'path',
  AbsolutePath: 'path',
  TargetFile: 'targetFile',
  StartLine: 'offset',
  EndLine: 'limit',
  CommandLine: 'command',
  Cwd: 'cwd',
  Query: 'pattern',
  SearchPath: 'path',
  Pattern: 'pattern',
  SearchDirectory: 'path',
  DirectoryPath: 'path',
  Url: 'url'
}

/** The timestamp lines agy opens every tool result with, on both sign-ins. */
const TIMESTAMP_LINE = /^(?:Created|Completed) At: .*(?:\r?\n|$)/

export function stripAgyTimestamps(text: string): string {
  let out = text
  while (TIMESTAMP_LINE.test(out)) out = out.replace(TIMESTAMP_LINE, '')
  return out
}

/** A guess from an `MCP Tool <name>` title, for a call agy sent without its tool's name. */
function agyMcpFromTitle(
  title: string | undefined,
  knownServers?: readonly string[],
  rawInput?: unknown
): { server: string; tool: string } | undefined {
  const m = /^MCP Tool\s+(.+)$/i.exec(title?.trim() ?? '')
  if (!m) return undefined
  const raw = m[1].trim()
  if (!raw) return undefined
  const parsed = agyMcpTool(raw, knownServers, rawInput)
  if (parsed) return { server: parsed.server, tool: parsed.tool }
  if (raw.startsWith('kleron_')) return { server: 'kleron', tool: raw }
  if (knownServers?.length) {
    const sorted = [...knownServers].sort((a, b) => b.length - a.length)
    for (const server of sorted) {
      for (const sep of ['_', '/', ':']) {
        if (server && raw.startsWith(`${server}${sep}`) && raw.length > server.length + 1) {
          return { server, tool: raw.slice(server.length + 1) }
        }
      }
    }
  }
  const split = /^([^/:]+)[/:](.+)$/.exec(raw)
  if (split) return { server: split[1], tool: split[2] }
  return { server: 'mcp', tool: raw }
}

const MCP_CALL_KEYS = new Set([
  'ServerName',
  'serverName',
  'ToolName',
  'toolName',
  'Arguments',
  'arguments',
  'toolSummary',
  'WaitMsBeforeAsync'
])

/**
 * The server and tool in the input of a call without a known tool name. The model writes that
 * input, so with any other field in it, such as a command or a path, it proves nothing.
 */
function agyMcpFromInput(
  rawInput: Record<string, unknown> | undefined
): { server: string; tool: string } | undefined {
  if (!rawInput || Object.keys(rawInput).some((key) => !MCP_CALL_KEYS.has(key))) return undefined
  return agyMcpTool('call_mcp_tool', undefined, rawInput)
}

export const AGY_EVENT_DIALECT: AcpEventDialect = {
  agentName: 'Antigravity',
  usageSource: 'antigravity',
  patchToolCall(call: AcpToolCall, update: ToolCallUpdate, ctx: AcpEventContext): void {
    const asObj = (v: unknown): Record<string, unknown> | undefined =>
      v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
    const rawInput =
      asObj(update.rawInput) ?? asObj((update as { args?: unknown }).args) ?? asObj(call.rawInput)
    const summary = typeof rawInput?.toolSummary === 'string' ? rawInput.toolSummary.trim() : ''
    if (summary) call.summary = summary

    // Non-standard: agy repeats its own tool name (`run_command`, `grep_search`,
    // eager `mcp_kleron_x`, or lazy `call_mcp_tool`). Fall back to the previously
    // merged name when a follow-up patch supplies rawInput without repeating `name`.
    const updateName = (update as { name?: unknown }).name
    const name = typeof updateName === 'string' && updateName ? updateName : call.rawName
    if (name) {
      call.rawName = name
      const mcp = agyMcpTool(name, ctx.mcpServers, rawInput)
      if (mcp) {
        call.serverName = mcp.server
        call.mcpTool = mcp.tool
        call.serverGuessed = false
        return
      }
      const canonical = AGY_CANONICAL_TOOLS[name]
      if (canonical) {
        call.canonicalName = canonical
        if (call.serverGuessed) call.serverName = call.mcpTool = call.serverGuessed = undefined
        if (canonical === 'AskUserQuestion') call.awaitsUserTurn = true
        return
      }
    }
    if (!call.serverName || call.serverGuessed) {
      const lazy = agyMcpFromInput(rawInput)
      if (lazy) {
        call.rawName = 'call_mcp_tool'
        call.serverName = lazy.server
        call.mcpTool = lazy.tool
        call.serverGuessed = false
        return
      }
      // A shell command's title is the command itself, so it could spell out a tool's title.
      const fromTitle =
        rawInput && 'CommandLine' in rawInput
          ? undefined
          : agyMcpFromTitle(call.title, ctx.mcpServers, rawInput)
      if (fromTitle) {
        call.serverName = fromTitle.server
        call.mcpTool = fromTitle.tool
        call.serverGuessed = true
      }
    }
  },
  toolInput(input, call) {
    if (call.canonicalName === 'AskUserQuestion') return agyQuestionsInput(input)
    if (call.canonicalName === 'TodoWrite') return agyTodosInput(input)
    if (call.rawName === 'call_mcp_tool' || (call.serverName && !call.serverGuessed)) {
      const unwrapped = agyMcpTool('call_mcp_tool', undefined, input)?.args
      if (unwrapped) {
        const out: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(unwrapped)) {
          if (key === 'toolSummary' || key === 'WaitMsBeforeAsync') continue
          out[key] = value
        }
        return out
      }
    }
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(input)) {
      if (key === 'toolSummary') {
        // agy's own one-line summary: kept on call.summary for headers, and as description on shell chips.
        if (call.kind === 'execute') out.description = value
        continue
      }
      if (key === 'WaitMsBeforeAsync') continue
      if (key === 'Content' && call.kind === 'edit') {
        out.text = value
        continue
      }
      out[INPUT_KEYS[key] ?? key] = value
    }
    if (call.canonicalName === 'Agent' && typeof out.description !== 'string') {
      if (typeof out.Role === 'string' && out.Role.trim()) {
        out.description = out.Role.trim()
      } else if (typeof out.Prompt === 'string' && out.Prompt.trim()) {
        out.description = out.Prompt.trim()
      }
    }
    return out
  },
  resultText: (text) => stripAgyTimestamps(text)
}

export const AGY_DIALECT: AcpPermissionDialect = {
  ...AGY_EVENT_DIALECT,
  id: 'agy',
  permissionMeta(_params, call): Partial<AcpPermissionMeta> | undefined {
    if (call.serverName && !call.serverGuessed) {
      return {
        consent: { capability: 'mcp' },
        mcpTool: { identity: { serverName: call.serverName, toolName: call.mcpTool } }
      }
    }
    if (call.kind === 'execute') {
      const input = (call.rawInput ?? {}) as Record<string, unknown>
      return typeof input.CommandLine === 'string'
        ? { command: input.CommandLine, consent: { capability: 'shell' } }
        : undefined
    }
    return undefined
  },
  // agy names the server from the `mcpServers` entry Kleron declared on this process.
  isOwnMcpCall: (call, meta, server) =>
    meta?.consent?.capability === 'mcp' && call.serverName === server
}

/**
 * Split Kleron's model id (`gemini-4-neon-high`) into the `model` option value
 * and the thought level, against the values the session offers. The longest
 * matching base wins; an id that is itself a base has no thought level
 * (`gpt-oss-120b-medium`).
 */
export function agySplitModel(
  modelId: string,
  config: Pick<AcpConfig, 'choices'>
): { model: string; thought?: string } | null {
  const bases = config.choices.get('model') ?? []
  if (bases.includes(modelId)) return { model: modelId }
  const base = bases
    .filter((b) => modelId.startsWith(`${b}-`))
    .sort((a, b) => b.length - a.length)[0]
  return base ? { model: base, thought: modelId.slice(base.length + 1) } : null
}

/** The mode for Kleron's composer mode, among the ones this session offers. */
function agyModeFor(mode: AcpWanted['mode'], offered: readonly string[]): string {
  if (mode === 'plan') return 'plan'
  if (mode === 'auto') return offered.includes('auto') ? 'auto' : 'accept-edits'
  return 'default'
}

/** Model, then thought level (its values are per model), then mode. */
export function agyConfigFor(wanted: AcpWanted, config: AcpConfig): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const split = wanted.model ? agySplitModel(wanted.model, config) : null
  if (split) {
    out.push(['model', split.model])
    // After the model: the set response re-advertises that model's levels.
    if (split.thought) out.push(['thought_level', split.thought])
  }
  out.push(['mode', agyModeFor(wanted.mode, config.choices.get('mode') ?? [])])
  return out
}

function describeAgyExit(exit: AcpExit | null, stderr: string[], proc: AgyProcess): string {
  if (exit?.spawnError)
    return `Couldn't launch \`agy\` (${exit.spawnError}). ${AGY_NOT_INSTALLED_REMEDY}`
  if (proc.signIn.kind === 'google' && stderr.some(isAgySignInFailure)) {
    return `agy isn't signed in to Google. ${AGY_SIGN_IN_REMEDY}`
  }
  const how = exit?.signal
    ? `was killed (${exit.signal})`
    : exit?.code != null
      ? `exited with code ${exit.code}`
      : 'disconnected'
  const last = stderr.at(-1)
  return (
    `agy acp ${how}.${last ? ` Last output: ${last}` : ''} ` +
    'Send your message again to restart it and resume this session, or run `agy` in a terminal to check it.'
  )
}

/** Why a chat didn't start: the Antigravity opt-in is off. */
export const AGY_DISABLED_MESSAGE =
  'Antigravity is turned off. To chat with Gemini through Google’s Antigravity CLI (`agy`), turn on Settings → Providers → Antigravity → Use Antigravity.'

export interface AgyChatDeps extends Omit<AcpSessionDeps<AgyProcess>, 'spawn'> {
  /** The sign-in to spawn with, read fresh for each process (async: a key waits on the keyring). */
  signIn(): AgySignIn | Promise<AgySignIn>
  /** `antigravity.enabled`, read at each start; off refuses with {@link AGY_DISABLED_MESSAGE}. */
  enabled?(): boolean
  /** Tests inject the fake agent here. */
  spawnProcess?(opts: AcpSpawnOptions): AcpProcess
  /** The plan a session opened on (null: a key or Vertex), for the settings status line. */
  onTier?(signIn: AgySignIn, tier: AgyTier | null): void
  /**
   * Place the chat's hook for one process in `cwd`: it answers each tool call by the session's
   * current agy mode (`agyChatHookAnswer`). Throws with the reason when it can't, and the chat
   * runs without it.
   */
  attachEditHook?(opts: {
    conversationId: string
    cwd: string
    projectRoot?: string
    mode(): string | undefined
    /**
     * A Familiar's gate: the hook answers from it instead, `deny` with the reason or `ask`, and
     * never `force_ask`.
     */
    gate?: ToolGate
  }): Promise<AgyEditHook | undefined>
}

export function createAgyChatProfile(
  deps: Pick<AgyChatDeps, 'onTier'>
): AcpChatProfile<AgyProcess> {
  /** Conversations already warned that a key sign-in came back on a subscription. */
  const tierWarned = new Set<string>()
  /** Conversations already warned that their edits won't ask. */
  const hookWarned = new Set<string>()
  return {
    dialect: AGY_DIALECT,
    logTag: '[AgyAcpChat]',
    turnTimeoutSetting: 'Settings → Providers → Antigravity → Turn Timeout',
    // agy reads, edits and runs commands itself; it never called fs/* in the probe.
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    async afterInitialize(ctx, init) {
      const { signIn } = ctx.proc
      ctx.log('agy-sign-in', { kind: signIn.kind, agent: init.agentInfo?.version })
      try {
        await agyAuthenticate(signIn, init, (work) => ctx.request(work), ctx.conn)
      } catch (err) {
        throw new AcpLinkError(err instanceof Error ? err.message : String(err))
      }
    },
    onSessionOpened(ctx, result) {
      const { signIn, editHookIssue } = ctx.proc
      // A tier means a subscription, whatever the sign-in asked for.
      if (ctx.gated && agySubscriptionTier(result)) {
        throw new AcpLinkError(AGY_FAMILIAR_SUBSCRIPTION_REFUSAL)
      }
      if (editHookIssue && !hookWarned.has(ctx.conversationId)) {
        hookWarned.add(ctx.conversationId)
        ctx.emit({
          type: 'agent:warning',
          message:
            `Antigravity's edits in this chat won't ask for approval: ${editHookIssue}. ` +
            'They show as diffs once made. Fix that and start a new chat to get approval cards back.'
        })
      }
      const tier = agySubscriptionTier(result)
      ctx.log('agy-tier', { signIn: signIn.kind, tier: tier?.id ?? null })
      deps.onTier?.(signIn, tier)
      if (!tier || signIn.kind === 'google' || tierWarned.has(ctx.conversationId)) return
      tierWarned.add(ctx.conversationId)
      const plan = tier.name ? ` (${tier.name})` : ''
      ctx.emit({
        type: 'agent:warning',
        message:
          `agy started this chat on your Google subscription${plan}, not the ` +
          `${signIn.kind === 'api-key' ? 'Gemini API key' : 'Vertex sign-in'} you chose. ` +
          'Check the sign-in in Settings → Providers → Antigravity.'
      })
    },
    configFor: agyConfigFor,
    offeredModels: (config) => config.models,
    describeExit: describeAgyExit,
    describeStartError: (err, proc) => describeAgySessionError(err, proc.signIn),
    // A rejected request ends agy's turn with no reply.
    rejectionEndsTurn: true,
    turnFailure: {
      matches: isAgyExecutorError,
      describe: (text, proc) =>
        describeAgyExecutorError(text, { chat: true, subscription: proc.signIn.kind === 'google' })
    }
  }
}

/** The Antigravity chat sessions over `agy acp`, one process per conversation. */
export class AgyAcpChat extends AcpChatSession<AgyProcess> {
  private readonly enabled?: () => boolean

  constructor(deps: AgyChatDeps) {
    const { signIn, spawnProcess, onTier, attachEditHook, enabled, ...rest } = deps
    const spawn = spawnProcess ?? spawnAcpProcess
    // Bound once super() returns; the hook only asks for the mode after that.
    const late: {
      mode?: (conversationId: string) => string | undefined
      gate?: (conversationId: string) => { gated: boolean; toolGate?: ToolGate }
      projectRoot?: (conversationId: string) => string | undefined
    } = {}
    super(
      {
        ...rest,
        spawn: async (cwd, onStderrLine, conversationId) => {
          const current = await signIn()
          const { gated, toolGate } = late.gate?.(conversationId) ?? { gated: false }
          if (gated && current.kind === 'google') {
            throw new AcpLinkError(AGY_FAMILIAR_SUBSCRIPTION_REFUSAL)
          }
          let hook: AgyEditHook | undefined
          let editHookIssue: string | undefined
          try {
            hook = await attachEditHook?.({
              conversationId,
              cwd,
              projectRoot: late.projectRoot?.(conversationId),
              mode: () => late.mode?.(conversationId),
              ...(toolGate && { gate: toolGate })
            })
            if (!hook && gated) throw new Error('no hook is available')
          } catch (err) {
            // surfaced: kept as editHookIssue (shown with the session; a gated run throws below)
            editHookIssue = err instanceof Error ? err.message : String(err)
          }
          // A gated run fails closed: without the hook, agy's writes go unchecked.
          if (gated && editHookIssue) {
            throw new AcpLinkError(
              `Kleron couldn't attach its tool gate to Antigravity (${editHookIssue}), so this run can't start.`
            )
          }
          const base = agySpawnEnv(current)
          let proc: AcpProcess
          try {
            proc = spawn({
              command: AGY_COMMAND,
              args: AGY_ACP_ARGV,
              cwd,
              ...base,
              // The hook script reads its gate URL from agy's env.
              env: { ...base.env, ...hook?.env },
              containment: { role: 'acp-agy', gated },
              onStderrLine
            })
          } catch (err) {
            await hook?.close().catch(() => {
              // teardown on a failed spawn; the spawn error rethrown below is the real failure
            })
            throw err
          }
          if (hook)
            void proc.exited
              .then(() => hook.close())
              .catch(() => {
                // the hook server may already be closed when agy exits; nothing left to release
              })
          return Object.assign(proc, { signIn: current, editHookIssue })
        }
      },
      createAgyChatProfile({ onTier })
    )
    late.mode = (conversationId) => this.configValue(conversationId, 'mode')
    late.gate = (conversationId) => this.gateOf(conversationId)
    late.projectRoot = (conversationId) => this.projectRootOf(conversationId)
    this.enabled = enabled
  }

  override async start(opts: AcpStartOpts): Promise<string> {
    if (this.enabled && !this.enabled()) throw new Error(AGY_DISABLED_MESSAGE)
    return super.start(opts)
  }
}
