/**
 * KiroAcpSession: Kiro CLI chat over ACP, one `kiro-cli acp` process per
 * Kleron conversation (spec `kiro-cli-acp-integration`, "Runtime shape"), on
 * the shared {@link AcpChatSession}. This file is what Kiro does differently:
 *
 * - **V3 gate**: `initialize` must advertise `_meta.kiro.replayMarking`, and
 *   replayed `session/load` updates carry `_meta.kiro.replay`.
 * - **client tools**: Kiro's `read_file`, `fs_write` and `execute_bash` run
 *   through Kleron's `fs/*` and `terminal/*` (`clientTools.ts`), so the
 *   capabilities are advertised on and every `terminal/create` needs an
 *   approval the user gave on the permission card.
 * - **initial values** ride `session/new` as `_meta.kiro` (V3 rejects the
 *   launch flags and ignores a plain `model` key).
 * - **config**: Kleron's mode maps onto Kiro's `autopilot` and `mode`, and
 *   effort onto the model's `effortLevel` (see {@link kiroConfigFor}).
 * - **MCP status** arrives as `_kiro/mcp/status`.
 *
 * Electron-free (vitest has no electron stub); `session.ts` wires the deps.
 */
import { kiroEffortValue } from '../../../shared/kiroCatalog'
import {
  AcpChatSession,
  AcpLinkError,
  type AcpChatProfile,
  type AcpClientSide,
  type AcpConfig,
  type AcpMcpAttachment,
  type AcpPermissionMode,
  type AcpSessionDeps,
  type AcpStartOpts,
  type AcpWanted
} from '../acp/AcpChatSession'
import { KiroClientTools, kiroShell } from './clientTools'
import { KiroApprovals } from './executionPolicy'
import type { KiroExit, KiroProcess } from './kiroProcess'
import { KIRO_PERMISSION_DIALECT } from './permissions'
import {
  kiroMeta,
  type KiroAgentCapabilitiesMeta,
  type KiroMcpStatusParams,
  type KiroSessionNewMeta,
  type KiroUpdateMeta
} from './types'

export const KIRO_V3_REQUIRED_MESSAGE = 'Kiro CLI is too old for ACP V3: run `kiro-cli update`.'

export type KiroPermissionMode = AcpPermissionMode
export type KiroSessionDeps = AcpSessionDeps<KiroProcess>
export type KiroMcpAttachment = AcpMcpAttachment
export type KiroStartOpts = AcpStartOpts

/**
 * The config Kiro should run with. Model first, then effort, because effort
 * values are per model and the model's set response re-advertises them.
 * An effort the current model doesn't advertise is left out: Kiro would
 * accept it silently and ignore it.
 *
 * `autopilot` is on only in Auto: `off` adds Kiro's turn-level "Review
 * changes" step, and neither value skips per-tool approval (WS28-1 finding
 * 5), so Auto's no-card edits come from the renderer answering allow-once,
 * after Kleron's policy. Plan selects Kiro's `plan` mode; leaving it restores
 * the previous mode, and any other mode Kiro is in is left alone.
 */
export function kiroConfigFor(wanted: AcpWanted, config: AcpConfig): Array<[string, string]> {
  const { mode } = wanted
  const out: Array<[string, string]> = []
  if (wanted.model) out.push(['model', wanted.model])
  const effort = kiroEffortValue(wanted.effort, config.choices.get('effortLevel') ?? [])
  if (effort) out.push(['effortLevel', effort])
  out.push(['autopilot', mode === 'auto' ? 'on' : 'off'])
  if (mode === 'plan') {
    out.push(['mode', 'plan'])
  } else if (config.values.get('mode') === 'plan') {
    const back = config.baseMode ?? config.choices.get('mode')?.find((v) => v !== 'plan')
    if (back) out.push(['mode', back])
  }
  return out
}

/** Describe an exit the user can act on. */
function describeKiroExit(exit: KiroExit | null, stderr: string[]): string {
  if (exit?.spawnError) {
    return `Couldn't launch \`kiro-cli\` (${exit.spawnError}). Check that Kiro CLI is installed and on your PATH, then retry.`
  }
  if (stderr.some((l) => /not logged in/i.test(l))) {
    return 'Kiro CLI is signed out. Run `kiro-cli login`, then retry.'
  }
  const how = exit?.signal
    ? `was killed (${exit.signal})`
    : exit?.code != null
      ? `exited with code ${exit.code}`
      : 'disconnected'
  const last = stderr.at(-1)
  return (
    `Kiro CLI ${how}.${last ? ` Last output: ${last}` : ''} ` +
    'Send your message again to restart it and resume this session, or run `kiro-cli doctor` if it keeps happening.'
  )
}

/** Kiro's client tools and the shell approvals its `terminal/create` needs, as one client side. */
function kiroClientSide(
  opts: Parameters<NonNullable<AcpChatProfile['clientSide']>>[0]
): AcpClientSide {
  const approvals = new KiroApprovals()
  const tools = new KiroClientTools({ ...opts, approvals })
  return {
    get terminalCount() {
      return tools.terminalCount
    },
    readTextFile: (p) => tools.readTextFile(p),
    writeTextFile: (p) => tools.writeTextFile(p),
    createTerminal: (p) => tools.createTerminal(p),
    terminalOutput: (p) => tools.terminalOutput(p),
    waitForExit: (p) => tools.waitForExit(p),
    killTerminal: (p) => tools.killTerminal(p),
    releaseTerminal: (p) => tools.releaseTerminal(p),
    onPermissionAnswered: (req, res) => approvals.record(req, res),
    endTurn: () => approvals.endTurn(),
    killAll: () => tools.killAll(),
    releaseAll: () => tools.releaseAll(),
    clear: () => approvals.clear()
  }
}

export const KIRO_CHAT_PROFILE: AcpChatProfile<KiroProcess> = {
  dialect: KIRO_PERMISSION_DIALECT,
  logTag: '[KiroAcpSession]',
  turnTimeoutSetting: 'Settings → Agent runtimes → Kiro → Turn Timeout',
  // All three are fully implemented in `clientTools.ts`. With them on, Kiro's
  // read_file, fs_write and execute_bash run through Kleron.
  clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
  async afterInitialize(ctx, init) {
    const kiro = kiroMeta<KiroAgentCapabilitiesMeta>(init.agentCapabilities)
    ctx.log('kiro-capabilities', { replayMarking: kiro?.replayMarking === true })
    if (kiro?.replayMarking !== true) throw new AcpLinkError(KIRO_V3_REQUIRED_MESSAGE)
  },
  newSessionMeta(wanted) {
    const meta: KiroSessionNewMeta = {
      shellType: kiroShell().type,
      // Initial values only: syncConfig validates both against what this
      // session advertises before the first prompt (Kiro accepts unknown
      // ones silently and fails the prompt later).
      ...(wanted.model ? { modelId: wanted.model } : {}),
      ...(wanted.effort ? { effortLevel: wanted.effort } : {})
    }
    return { kiro: meta }
  },
  isReplay: (update) => kiroMeta<KiroUpdateMeta>(update)?.replay === true,
  configFor: kiroConfigFor,
  offeredModels: (config) => config.choices.get('model'),
  describeExit: describeKiroExit,
  vendorPrefix: '_kiro',
  clientSide: kiroClientSide,
  // Kleron's server status, as `_kiro/mcp/status` reports it per declared server.
  onVendorNotification(method, params, ctx) {
    if (method !== '_kiro/mcp/status' || !ctx.kleronServer) return
    const servers = (params as KiroMcpStatusParams | undefined)?.servers
    const server = servers?.find((s) => s?.name === ctx.kleronServer)
    if (server?.status) ctx.reportMcpStatus(server.status, server.errorMessage)
  }
}

export class KiroAcpSession extends AcpChatSession<KiroProcess> {
  constructor(deps: KiroSessionDeps) {
    super(deps, KIRO_CHAT_PROFILE)
  }
}
