/**
 * Kiro's native `session/request_permission` → Kleron's permission card (spec
 * `kiro-cli-acp-integration`, "Permissions and security", KIRO-5).
 *
 * Each request:
 *
 * 1. **Is correlated.** Its JSON-RPC id, ACP session id and `toolCallId` travel
 *    into the log, and the card carries the `toolCallId` as `toolUseId`. A
 *    request naming another session is refused.
 * 2. **Meets Kleron's policy first.** {@link kiroPolicyDenial} runs the shared
 *    execution helper on the tool call's standard ACP `kind`, `locations` and
 *    `rawInput`, merged from the `tool_call` updates that preceded the request.
 *    A denial is answered with Kiro's `reject_once` at once and shown as a
 *    `policyDenied` card that no UI path can turn into an allow. This is the
 *    only Kleron gate for Kiro's native `delete_file`.
 * 3. **Otherwise claims the conversation's one blocking-interaction slot** (the
 *    broker every blocking card shares, via `requestKleronDecision`) and shows
 *    Kiro's options exactly as supplied. A second request while a card is live
 *    is refused with `reject_once`, never stacked.
 * 4. **Is answered with a once-option only.** Kleron never selects a `*_always`
 *    option, so it never writes persistent consent. A deny from either side
 *    stays a deny.
 *
 * Cancel, stop and crash answer every pending request `cancelled` and drop its
 * card. A decision that arrives after that is a logged no-op. Nothing waits
 * forever: the card times out on the shared interaction timeout.
 *
 * A Familiar run's tool gate (WS31-9) sees every request first, before
 * anything below: {@link kiroGateCalls} maps it into the gate's calls, and a
 * refusal is Kiro's `reject_once`. Kiro's reply carries no reason, so the run
 * prompt says what a rejection means (`gatedRunPromptNote`).
 *
 * Kiro asks before every MCP call, Kleron's own included. A call to the Kleron
 * MCP server this process was given (WS28-8) is allowed once without a card,
 * like Cursor's `--approve-mcps`: those tools carry Kleron's own gates (mode,
 * preview grants, their own question and plan cards). See {@link isKleronMcpCall}.
 *
 * Otherwise `_meta.kiro` (consent, MCP annotations) is a display hint and
 * never feeds the policy. The one field read for more than display is the
 * shell `command`, and that can only narrow what runs: the approval binds to
 * that exact string (`KiroApprovals`), and the card shows that same string.
 *
 * Electron-free (vitest has no electron stub); `KiroAcpSession` owns one
 * instance per conversation and the app injects `requestKleronDecision`.
 */
import type {
  JsonRpcId,
  RequestPermissionRequest,
  RequestPermissionResponse
} from '@agentclientprotocol/sdk'
import {
  defaultOptionId,
  optionBehavior,
  type PermissionDecision,
  type PermissionHandler,
  type PermissionOption,
  type ToolGate,
  type ToolGateCall,
  type ToolGateVerdict
} from '../../../shared/permissions'
import { InteractionBusyError } from '../../services/KleronMcpInteractionBroker'
import type { KleronDecisionRequest } from '../../services/requestKleronDecision'
import {
  displayPath,
  kiroToolDisplay,
  peekKiroToolCall,
  type KiroEvent,
  type KiroEventState,
  type KiroToolCall
} from './events'
import { evaluateKiroExecution, type KiroExecutionDecision } from './executionPolicy'
import { kiroMeta, type KiroPermissionMeta } from './types'

/** Request ids of display-only policy cards; a reply to one is a no-op. */
export const KIRO_POLICY_REQUEST_PREFIX = 'kiro-policy:'

/** ACP tool kinds that name files. Every kind but `read` is checked as a write. */
const PATH_KINDS = new Set(['read', 'edit', 'delete', 'move'])

/** `requestKleronDecision` in the app: claim the slot, show the card, await the user. */
export type KiroDecide = (opts: {
  conversationId: string
  emit: (partial: KiroEvent) => void
  request: KleronDecisionRequest
  signal: AbortSignal
}) => Promise<PermissionDecision>

/**
 * A main-side {@link PermissionHandler} as the decide step (WS31-8): no card,
 * no broker slot. A handler failure is a deny, so Kiro gets `reject_once`
 * rather than a cancellation.
 */
export function kiroHandlerDecide(handler: PermissionHandler): KiroDecide {
  let seq = 0
  return async ({ conversationId, request, signal }) => {
    const requestId = `kiro-gate:${++seq}`
    const { toolName, toolInput, description, toolUseId, options } = request
    try {
      const decision = await handler({
        conversationId,
        request: { requestId, toolName, toolInput, description, toolUseId, options },
        signal
      })
      return { ...decision, requestId }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      return { requestId, behavior: 'deny', message: `Kleron's permission check failed: ${reason}` }
    }
  }
}

/**
 * The decide step of a session whose tool gate already allowed the request:
 * allow once, with no card. Kleron's own policy (`kiroPolicyDenial`) still ran
 * in between, so it can only narrow what the gate allowed.
 */
export const kiroGateAllowed: KiroDecide = async () => ({
  requestId: 'kiro-gate',
  behavior: 'allow'
})

export interface KiroPermissionsOptions {
  conversationId: string
  /** The allowed roots for this session, as `kiroAllowedRoots` builds them. */
  roots(): readonly string[]
  /** The live Kiro session id; a request naming another session is refused. */
  sessionId(): string | undefined
  /** Display paths on the card are relative to this. */
  cwd(): string
  /** The merged tool-call updates the request's `toolCallId` refers to. */
  events(): KiroEventState
  emit(partial: KiroEvent): void
  /** Absent: every request that passes the policy is rejected once. */
  decide?: KiroDecide
  /** The name of the Kleron MCP server attached to the live process, if any. */
  kleronMcpServer?(): string | undefined
  /** Decides every request before the Kleron MCP auto-allow, the policy and `decide` (WS31-9). */
  toolGate?: ToolGate
  log(event: string, meta?: Record<string, unknown>): void
}

interface PendingPermission {
  rpcId: JsonRpcId
  toolCallId: string
  abort: AbortController
  settle(response: RequestPermissionResponse): void
}

const CANCELLED: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } }

/** The once-option for a behavior, or `cancelled` when Kiro offered none. */
function onceResponse(
  options: PermissionOption[],
  behavior: PermissionDecision['behavior']
): RequestPermissionResponse {
  const optionId = defaultOptionId(options, behavior)
  return optionId ? { outcome: { outcome: 'selected', optionId } } : CANCELLED
}

/**
 * Turn the user's decision into Kiro's reply. Only a deliberate allow (an
 * allow with no option, or with an allow option Kiro offered) allows; a deny,
 * a reject option or an unknown option all deny. Either way the reply is the
 * matching *once* option: an `*_always` choice is answered as its once form.
 */
export function kiroPermissionResponse(
  options: PermissionOption[],
  decision: PermissionDecision
): RequestPermissionResponse {
  const chosen = decision.optionId
    ? options.find((o) => o.optionId === decision.optionId)
    : undefined
  const allow =
    decision.behavior === 'allow' &&
    (decision.optionId === undefined ||
      (chosen !== undefined && optionBehavior(chosen.kind) === 'allow'))
  return onceResponse(options, allow ? 'allow' : 'deny')
}

function isShell(call: KiroToolCall, meta: Partial<KiroPermissionMeta> | undefined): boolean {
  return call.kind === 'execute' || typeof meta?.command === 'string'
}

function rawInput(call: KiroToolCall): Record<string, unknown> {
  const input = call.rawInput
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {}
}

/** The command an approval binds to: `_meta.kiro.command`, which `terminal/create` repeats. */
function shellCommand(call: KiroToolCall, meta: Partial<KiroPermissionMeta> | undefined): string {
  if (typeof meta?.command === 'string') return meta.command
  const command = rawInput(call).command
  return typeof command === 'string' ? command : ''
}

/**
 * True for a call to Kleron's own MCP server `server`: an `mcp` consent whose
 * identity and title (`@<server>/<tool>`) both name it. Kiro owns the server
 * namespace, and a user's own server can't share the name Kleron declared.
 */
export function isKleronMcpCall(
  call: KiroToolCall,
  meta: Partial<KiroPermissionMeta> | undefined,
  server: string | undefined
): boolean {
  return (
    !!server &&
    meta?.consent?.capability === 'mcp' &&
    meta.mcpTool?.identity?.serverName === server &&
    !!call.title?.startsWith(`@${server}/`)
  )
}

/** The paths a file tool names: its locations, plus `path` / `targetFile` in its input. */
function toolPaths(call: KiroToolCall): Set<string> {
  const input = rawInput(call)
  const paths = new Set(call.locations.map((l) => l.path))
  for (const key of ['path', 'targetFile']) {
    if (typeof input[key] === 'string') paths.add(input[key])
  }
  return paths
}

/**
 * A permission request as the tool gate's calls (spec-familiar §14.1): a shell
 * call by the exact command `terminal/create` will run, an MCP call by Kiro's
 * resolved identity, a file tool one call per path it names, and a turn
 * review one write per file it keeps. Anything else goes by its ACP `kind`.
 */
export function kiroGateCalls(
  call: KiroToolCall,
  meta: Partial<KiroPermissionMeta> | undefined,
  cwd: string
): ToolGateCall[] {
  const input = rawInput(call)
  const toolUseId = call.callId
  if (meta?.type === 'turn_approval') {
    return (meta.files ?? []).flatMap((f) =>
      typeof f?.path === 'string' ? [{ tool: 'fs_write', input: { path: f.path }, cwd }] : []
    )
  }
  if (isShell(call, meta)) {
    const runIn = typeof input.cwd === 'string' ? input.cwd : cwd
    return [{ tool: 'shell', input: { command: shellCommand(call, meta) }, cwd: runIn, toolUseId }]
  }
  const identity = meta?.mcpTool?.identity
  if (meta?.consent?.capability === 'mcp' || identity) {
    const server = identity?.serverName ?? call.serverName ?? ''
    const tool = identity?.toolName ?? call.title ?? ''
    return [{ tool, input, mcp: { server, tool }, cwd, toolUseId }]
  }
  if (call.kind && PATH_KINDS.has(call.kind)) {
    const tool = call.kind === 'read' ? 'read' : 'fs_write'
    const paths = [...toolPaths(call)]
    // No path: the gate sees the call as it came, and decides it unknown.
    if (!paths.length) return [{ tool, input, cwd, toolUseId }]
    return paths.map((path) => ({ tool, input: { path }, cwd, toolUseId }))
  }
  return [{ tool: call.kind ?? call.title ?? 'unknown', input, cwd, toolUseId }]
}

/** The gate's verdict on a request: the first refusal among its calls, or an allow. */
function gateKiroRequest(
  gate: ToolGate,
  call: KiroToolCall,
  meta: Partial<KiroPermissionMeta> | undefined,
  cwd: string
): ToolGateVerdict {
  const calls = kiroGateCalls(call, meta, cwd)
  if (!calls.length) return { allow: false, reason: 'Refused: the request names nothing to check.' }
  // A request with several paths shares one tool-call id; only the first may
  // carry it, or the ledger would hand the first path's verdict to the rest.
  for (const [i, c] of calls.entries()) {
    const verdict = gate.decide(i === 0 ? c : { ...c, toolUseId: undefined })
    if (!verdict.allow) return verdict
  }
  return { allow: true, reason: 'Allowed.' }
}

/**
 * Kleron's verdict on a permission request, before anyone sees it: the
 * refusal reason, or null when the user may decide. Shell is checked for its
 * command and cwd; a file tool for every path it names, failing closed when
 * it names none. Other tools (MCP, search, Kiro's turn review) are the
 * user's call.
 */
export function kiroPolicyDenial(
  call: KiroToolCall,
  meta: Partial<KiroPermissionMeta> | undefined,
  roots: readonly string[]
): string | null {
  const input = rawInput(call)
  const verdict = (d: KiroExecutionDecision): string | null => (d.allow ? null : d.reason)
  if (isShell(call, meta)) {
    const cwd = typeof input.cwd === 'string' ? input.cwd : undefined
    return verdict(
      evaluateKiroExecution({ kind: 'shell', command: shellCommand(call, meta), cwd }, roots)
    )
  }
  if (!call.kind || !PATH_KINDS.has(call.kind)) return null
  const paths = toolPaths(call)
  if (!paths.size) {
    return (
      `Refused: Kleron couldn't tell which file this ${call.kind} touches, ` +
      'so it can’t confirm it stays inside the workspace.'
    )
  }
  const kind = call.kind === 'read' ? 'read' : 'write'
  for (const path of paths) {
    const reason = verdict(evaluateKiroExecution({ kind, path }, roots))
    if (reason) return reason
  }
  return null
}

export class KiroPermissions {
  private pending = new Set<PendingPermission>()
  private policyCards = 0

  constructor(private readonly opts: KiroPermissionsOptions) {}

  /** Requests still waiting on the user. */
  get pendingCount(): number {
    return this.pending.size
  }

  /** True for a policy card's request id, whose reply is a no-op. */
  static isPolicyCard(requestId: string): boolean {
    return requestId.startsWith(KIRO_POLICY_REQUEST_PREFIX)
  }

  /** Answer one `session/request_permission`. Always settles. */
  async answer(
    params: RequestPermissionRequest,
    rpcId: JsonRpcId
  ): Promise<RequestPermissionResponse> {
    const options = params.options.map(({ optionId, name, kind }) => ({ optionId, name, kind }))
    const corr = { rpcId, toolCallId: params.toolCall.toolCallId }
    const own = this.opts.sessionId()
    if (own && params.sessionId !== own) {
      this.opts.log('permission-refused', { ...corr, reason: 'foreign-session' })
      return onceResponse(options, 'deny')
    }
    const call = peekKiroToolCall(this.opts.events(), params.toolCall)
    const meta = kiroMeta<KiroPermissionMeta>(params)
    // Before the Kleron MCP auto-allow: a Familiar may not, say, move a card to done.
    const { toolGate } = this.opts
    if (toolGate) {
      const verdict = gateKiroRequest(toolGate, call, meta, this.opts.cwd())
      if (!verdict.allow) {
        this.opts.log('permission-gate-denied', {
          ...corr,
          kind: call.kind,
          reason: verdict.reason
        })
        return onceResponse(options, 'deny')
      }
    }
    if (isKleronMcpCall(call, meta, this.opts.kleronMcpServer?.())) {
      this.opts.log('permission-kleron-mcp', { ...corr, tool: meta?.mcpTool?.identity?.toolName })
      return onceResponse(options, 'allow')
    }
    const card = this.card(call, meta, options)

    const denial = kiroPolicyDenial(call, meta, this.opts.roots())
    if (denial) {
      this.opts.log('permission-policy-denied', { ...corr, kind: call.kind })
      // Shown, never answerable: Kiro already has its reply.
      const { message, ...permission } = card
      this.opts.emit({
        type: 'agent:permission-request',
        message,
        permission: {
          ...permission,
          requestId: `${KIRO_POLICY_REQUEST_PREFIX}${++this.policyCards}`,
          policyDenied: { reason: denial }
        }
      })
      return onceResponse(options, 'deny')
    }
    const { decide } = this.opts
    if (!decide) {
      this.opts.log('permission-rejected', { ...corr, reason: 'no-handler' })
      return onceResponse(options, 'deny')
    }

    let settle!: (response: RequestPermissionResponse) => void
    const settled = new Promise<RequestPermissionResponse>((r) => (settle = r))
    const pending: PendingPermission = { ...corr, abort: new AbortController(), settle }
    const finish = (response: RequestPermissionResponse, event: string, extra = {}): void => {
      this.pending.delete(pending)
      this.opts.log(event, { ...corr, outcome: outcomeOf(response), ...extra })
      settle(response)
    }
    this.pending.add(pending)
    this.opts.log('permission-requested', { ...corr, kind: call.kind })
    // A synchronous throw (the broker's busy check) counts as a rejection too.
    new Promise<PermissionDecision>((resolve) =>
      resolve(
        decide({
          conversationId: this.opts.conversationId,
          emit: this.opts.emit,
          request: card,
          signal: pending.abort.signal
        })
      )
    ).then(
      (decision) => {
        if (!this.pending.has(pending)) {
          this.opts.log('permission-stale', { ...corr })
          return
        }
        finish(kiroPermissionResponse(options, decision), 'permission-resolved')
      },
      (err: unknown) => {
        if (!this.pending.has(pending)) return
        // Busy: another card is live. Refuse rather than stack a second one.
        if (err instanceof InteractionBusyError) {
          finish(onceResponse(options, 'deny'), 'permission-busy')
        } else {
          finish(CANCELLED, 'permission-failed', {
            error: err instanceof Error ? err.message : String(err)
          })
        }
      }
    )
    return settled
  }

  /** Turn end, cancel, stop or crash: answer every pending request `cancelled` and drop its card. */
  cancelAll(reason: string): void {
    for (const pending of [...this.pending]) {
      this.pending.delete(pending)
      this.opts.log('permission-cancelled', {
        rpcId: pending.rpcId,
        toolCallId: pending.toolCallId,
        reason
      })
      pending.settle(CANCELLED)
      pending.abort.abort()
    }
  }

  /** The card, as the tool's chip would show it. */
  private card(
    call: KiroToolCall,
    meta: Partial<KiroPermissionMeta> | undefined,
    options: PermissionOption[]
  ): KleronDecisionRequest {
    const ctx = { cwd: this.opts.cwd() }
    const display = kiroToolDisplay(call, ctx)
    let { toolName, toolInput } = display
    if (meta?.type === 'turn_approval') {
      // `autopilot: off` asks once per turn to keep the edits it made.
      toolName = call.title ?? 'Review changes'
      toolInput = {
        files: (meta.files ?? []).flatMap((f) =>
          typeof f?.path === 'string' ? [displayPath(f.path, ctx)] : []
        )
      }
    } else if (isShell(call, meta)) {
      // What the user approves is exactly what `terminal/create` may run.
      toolInput = { ...toolInput, command: shellCommand(call, meta) }
    }
    return {
      toolName,
      toolInput,
      message: display.message,
      ...(call.title ? { description: call.title } : {}),
      toolUseId: call.callId,
      options
    }
  }
}

function outcomeOf(response: RequestPermissionResponse): string {
  return response.outcome.outcome === 'selected' ? response.outcome.optionId : 'cancelled'
}
