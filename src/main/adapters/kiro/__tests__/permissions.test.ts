import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
  ToolCallUpdate
} from '@agentclientprotocol/sdk'
import type {
  PermissionDecision,
  PermissionHandlerRequest,
  PermissionOption,
  ToolGate,
  ToolGateCall
} from '../../../../shared/permissions'
import { InteractionBusyError } from '../../../services/KleronMcpInteractionBroker'
import {
  createKiroEventState,
  normalizeKiroUpdate,
  peekKiroToolCall,
  type KiroEvent
} from '../events'
import {
  KIRO_POLICY_REQUEST_PREFIX,
  KiroPermissions,
  kiroGateAllowed,
  kiroHandlerDecide,
  kiroPermissionResponse,
  kiroPolicyDenial,
  type KiroDecide
} from '../permissions'

const base = realpathSync(mkdtempSync(join(tmpdir(), 'kiro-perm-')))
const ws = join(base, 'ws')
mkdirSync(ws)
afterAll(() => rmSync(base, { recursive: true, force: true }))

const FOUR: PermissionOption[] = [
  { optionId: 'accept', name: 'Allow', kind: 'allow_once' },
  { optionId: 'always-accept', name: 'Always allow', kind: 'allow_always' },
  { optionId: 'reject', name: 'Deny', kind: 'reject_once' },
  { optionId: 'always-reject', name: 'Always deny', kind: 'reject_always' }
]

const selected = (optionId: string): RequestPermissionResponse => ({
  outcome: { outcome: 'selected', optionId }
})
const decision = (d: Omit<PermissionDecision, 'requestId'>): PermissionDecision => ({
  requestId: 'kleron-mcp:1',
  ...d
})

describe('kiroPermissionResponse', () => {
  it('echoes a once-option the user picked', () => {
    expect(
      kiroPermissionResponse(FOUR, decision({ behavior: 'allow', optionId: 'accept' }))
    ).toEqual(selected('accept'))
    expect(
      kiroPermissionResponse(FOUR, decision({ behavior: 'deny', optionId: 'reject' }))
    ).toEqual(selected('reject'))
  })

  it('never selects an always option: it answers the once form', () => {
    expect(
      kiroPermissionResponse(FOUR, decision({ behavior: 'allow', optionId: 'always-accept' }))
    ).toEqual(selected('accept'))
    expect(
      kiroPermissionResponse(FOUR, decision({ behavior: 'deny', optionId: 'always-reject' }))
    ).toEqual(selected('reject'))
  })

  it('lets a deny win over an allow option, and an unknown option deny', () => {
    expect(
      kiroPermissionResponse(FOUR, decision({ behavior: 'deny', optionId: 'accept' }))
    ).toEqual(selected('reject'))
    expect(
      kiroPermissionResponse(FOUR, decision({ behavior: 'allow', optionId: 'reject' }))
    ).toEqual(selected('reject'))
    expect(
      kiroPermissionResponse(FOUR, decision({ behavior: 'allow', optionId: 'bogus' }))
    ).toEqual(selected('reject'))
  })

  it('maps a decision without an option to the once-option, or cancelled when none exists', () => {
    expect(kiroPermissionResponse(FOUR, decision({ behavior: 'allow' }))).toEqual(
      selected('accept')
    )
    const allowOnly = FOUR.filter((o) => o.kind === 'allow_once')
    expect(kiroPermissionResponse(allowOnly, decision({ behavior: 'deny' }))).toEqual({
      outcome: { outcome: 'cancelled' }
    })
  })
})

describe('kiroPolicyDenial', () => {
  const state = createKiroEventState()
  const call = (patch: Omit<ToolCallUpdate, 'toolCallId'>): ReturnType<typeof peekKiroToolCall> =>
    peekKiroToolCall(state, { toolCallId: 't', ...patch })

  it('lets file tools inside the workspace through', () => {
    const write = call({ kind: 'edit', locations: [{ path: join(ws, 'out.txt') }] })
    expect(kiroPolicyDenial(write, undefined, [ws])).toBeNull()
  })

  it('refuses a path that traverses out of the workspace', () => {
    const write = call({ kind: 'edit', locations: [{ path: `${ws}/../escaped.txt` }] })
    expect(kiroPolicyDenial(write, undefined, [ws])).toMatch(/outside this chat/)
    const del = call({ kind: 'delete', rawInput: { targetFile: '/etc/passwd' } })
    expect(kiroPolicyDenial(del, undefined, [ws])).toMatch(/outside this chat/)
  })

  it('fails closed on a file tool that names no path', () => {
    expect(kiroPolicyDenial(call({ kind: 'delete' }), undefined, [ws])).toMatch(/couldn't tell/)
  })

  it('checks a shell command and its cwd, but not its content', () => {
    const shell = call({ kind: 'execute', rawInput: { command: 'rm -rf build' } })
    expect(kiroPolicyDenial(shell, { command: 'rm -rf build' }, [ws])).toBeNull()
    const outside = call({ kind: 'execute', rawInput: { command: 'ls', cwd: '/' } })
    expect(kiroPolicyDenial(outside, { command: 'ls' }, [ws])).toMatch(/outside this chat/)
    expect(kiroPolicyDenial(shell, { command: '' }, [ws])).toMatch(/empty command/)
  })

  it('never reads consent metadata, and leaves MCP and turn review to the user', () => {
    const write = call({ kind: 'edit', locations: [{ path: join(ws, 'a.txt') }] })
    const lying = { consent: { capability: 'fs_read' } }
    expect(kiroPolicyDenial(write, lying, ['/somewhere/else'])).toMatch(/outside this chat/)
    expect(
      kiroPolicyDenial(call({ kind: 'other', title: '@srv/tool' }), undefined, [ws])
    ).toBeNull()
    expect(
      kiroPolicyDenial(call({ title: 'Review changes' }), { type: 'turn_approval' }, [ws])
    ).toBeNull()
  })
})

// ── KiroPermissions lifecycle ────────────────────────────────────────────────

const SESSION = 'sess_test'

function request(
  toolCallId: string,
  extra: Partial<RequestPermissionRequest> = {}
): RequestPermissionRequest {
  return {
    sessionId: SESSION,
    toolCall: { toolCallId, status: 'pending', title: 'Write File' },
    options: FOUR,
    ...extra
  }
}

function bridge(decide?: KiroDecide): {
  permissions: KiroPermissions
  events: KiroEvent[]
  logs: string[]
  state: ReturnType<typeof createKiroEventState>
} {
  const events: KiroEvent[] = []
  const logs: string[] = []
  const state = createKiroEventState()
  const permissions = new KiroPermissions({
    conversationId: 'c',
    roots: () => [ws],
    sessionId: () => SESSION,
    cwd: () => ws,
    events: () => state,
    emit: (e) => void events.push(e),
    decide,
    log: (event) => void logs.push(event)
  })
  return { permissions, events, logs, state }
}

/** Seed the tool call the request names, as Kiro's `tool_call` update would. */
function seedWrite(state: ReturnType<typeof createKiroEventState>, id: string, path: string): void {
  normalizeKiroUpdate(
    {
      sessionUpdate: 'tool_call',
      toolCallId: id,
      title: 'Write File',
      kind: 'edit',
      status: 'pending',
      rawInput: { path, text: 'hi' },
      locations: [{ path }]
    },
    state,
    { cwd: ws }
  )
}

describe('KiroPermissions', () => {
  it('shows Kiro’s options exactly, tied to the tool call, and replies with the choice', async () => {
    let seen: Parameters<KiroDecide>[0] | undefined
    const { permissions, state } = bridge(async (opts) => {
      seen = opts
      return decision({ behavior: 'allow', optionId: 'accept' })
    })
    seedWrite(state, 'tc1', join(ws, 'out.txt'))
    await expect(permissions.answer(request('tc1'), 7)).resolves.toEqual(selected('accept'))
    expect(seen?.request).toMatchObject({
      toolName: 'Write',
      toolInput: { file_path: 'out.txt', content: 'hi' },
      toolUseId: 'tc1',
      options: FOUR
    })
    expect(permissions.pendingCount).toBe(0)
  })

  it('answers a policy denial itself with reject_once and a display-only card', async () => {
    let asked = false
    const { permissions, state, events } = bridge(async () => {
      asked = true
      return decision({ behavior: 'allow' })
    })
    seedWrite(state, 'tc2', '/etc/evil')
    await expect(permissions.answer(request('tc2'), 8)).resolves.toEqual(selected('reject'))
    expect(asked).toBe(false)
    const card = events.find((e) => e.type === 'agent:permission-request')?.permission
    expect(card?.requestId.startsWith(KIRO_POLICY_REQUEST_PREFIX)).toBe(true)
    expect(card?.policyDenied?.reason).toMatch(/outside this chat/)
    expect(KiroPermissions.isPolicyCard(card!.requestId)).toBe(true)
  })

  it('refuses rather than stacks while another card holds the slot', async () => {
    const { permissions, state, logs } = bridge(async () => {
      throw new InteractionBusyError()
    })
    seedWrite(state, 'tc3', join(ws, 'a.txt'))
    await expect(permissions.answer(request('tc3'), 9)).resolves.toEqual(selected('reject'))
    expect(logs).toContain('permission-busy')
  })

  it('answers cancelled when the card times out or fails', async () => {
    const { permissions, state } = bridge(async () => {
      throw new Error('No user response within 30 minutes')
    })
    seedWrite(state, 'tc4', join(ws, 'a.txt'))
    await expect(permissions.answer(request('tc4'), 10)).resolves.toEqual({
      outcome: { outcome: 'cancelled' }
    })
  })

  it('cancels pending requests, aborts their cards, and ignores a late decision', async () => {
    let late!: (d: PermissionDecision) => void
    let signal: AbortSignal | undefined
    const { permissions, state, logs } = bridge(
      (opts) =>
        new Promise((resolve) => {
          signal = opts.signal
          late = resolve
        })
    )
    seedWrite(state, 'tc5', join(ws, 'a.txt'))
    const reply = permissions.answer(request('tc5'), 11)
    await Promise.resolve()
    expect(permissions.pendingCount).toBe(1)
    permissions.cancelAll('interrupted')
    await expect(reply).resolves.toEqual({ outcome: { outcome: 'cancelled' } })
    expect(signal?.aborted).toBe(true)
    late(decision({ behavior: 'allow', optionId: 'accept' }))
    await new Promise((r) => setTimeout(r, 0))
    expect(logs).toContain('permission-stale')
    expect(permissions.pendingCount).toBe(0)
  })

  it('refuses a request naming another session, and rejects once with no handler', async () => {
    const asked: string[] = []
    const { permissions } = bridge(async () => {
      asked.push('x')
      return decision({ behavior: 'allow' })
    })
    await expect(
      permissions.answer(request('tc6', { sessionId: 'sess_other' }), 12)
    ).resolves.toEqual(selected('reject'))
    expect(asked).toEqual([])
    const { permissions: none } = bridge()
    await expect(
      none.answer(request('tc7', { toolCall: { toolCallId: 'tc7', kind: 'other' } }), 13)
    ).resolves.toEqual(selected('reject'))
  })

  it('shows a shell card with the exact command the approval binds to', async () => {
    let seen: Parameters<KiroDecide>[0] | undefined
    const { permissions } = bridge(async (opts) => {
      seen = opts
      return decision({ behavior: 'deny' })
    })
    const req = request('tc8', {
      toolCall: {
        toolCallId: 'tc8',
        kind: 'execute',
        title: 'Run Command',
        rawInput: { command: 'echo shown' }
      },
      _meta: { kiro: { command: 'echo bound' } }
    })
    await expect(permissions.answer(req, 14)).resolves.toEqual(selected('reject'))
    expect(seen?.request).toMatchObject({ toolName: 'Bash', toolInput: { command: 'echo bound' } })
  })
})

describe('kiroHandlerDecide', () => {
  it('hands the request to the handler with a session-owned id and Kiro’s options', async () => {
    const seen: PermissionHandlerRequest[] = []
    const { permissions, state } = bridge(
      kiroHandlerDecide(async (req) => {
        seen.push(req)
        return { requestId: 'ignored', behavior: 'allow' }
      })
    )
    seedWrite(state, 'tc9', join(ws, 'a.txt'))
    await expect(permissions.answer(request('tc9'), 15)).resolves.toEqual(selected('accept'))
    expect(seen).toHaveLength(1)
    expect(seen[0].conversationId).toBe('c')
    expect(seen[0].request).toMatchObject({
      requestId: 'kiro-gate:1',
      toolName: 'Write',
      toolUseId: 'tc9',
      options: FOUR
    })
  })

  it('answers a deny with reject_once, and a failing handler too rather than cancelling', async () => {
    const deny = bridge(
      kiroHandlerDecide(async (req) => ({
        requestId: req.request.requestId,
        behavior: 'deny',
        message: 'push needs approval'
      }))
    )
    seedWrite(deny.state, 'tc10', join(ws, 'a.txt'))
    await expect(deny.permissions.answer(request('tc10'), 16)).resolves.toEqual(selected('reject'))

    const failing = bridge(
      kiroHandlerDecide(async () => {
        throw new Error('gate offline')
      })
    )
    seedWrite(failing.state, 'tc11', join(ws, 'a.txt'))
    await expect(failing.permissions.answer(request('tc11'), 17)).resolves.toEqual(
      selected('reject')
    )
  })
})

describe('a tool gate (WS31-9)', () => {
  /** A gated bridge: the gate sees every request, and Kleron's MCP server is `kleron`. */
  function gated(allow: (call: ToolGateCall) => boolean): ReturnType<typeof bridge> & {
    seen: ToolGateCall[]
  } {
    const seen: ToolGateCall[] = []
    const toolGate: ToolGate = {
      decide: (call) => {
        seen.push(call)
        return allow(call) ? { allow: true, reason: 'ok' } : { allow: false, reason: 'no' }
      },
      covers: () => true
    }
    const events: KiroEvent[] = []
    const logs: string[] = []
    const state = createKiroEventState()
    const permissions = new KiroPermissions({
      conversationId: 'c',
      roots: () => [ws],
      sessionId: () => SESSION,
      cwd: () => ws,
      events: () => state,
      emit: (e) => void events.push(e),
      decide: kiroGateAllowed,
      kleronMcpServer: () => 'kleron',
      toolGate,
      log: (event) => void logs.push(event)
    })
    return { permissions, events, logs, state, seen }
  }

  const kleronMcp = (toolCallId: string): RequestPermissionRequest =>
    request(toolCallId, {
      toolCall: { toolCallId, status: 'pending', title: '@kleron/kleron_kanban_move_card' },
      _meta: {
        kiro: {
          consent: { capability: 'mcp' },
          mcpTool: { identity: { serverName: 'kleron', toolName: 'kleron_kanban_move_card' } }
        }
      }
    })

  it('runs before the Kleron MCP auto-allow, so a Familiar cannot mark a card done', async () => {
    const { permissions, logs, seen } = gated(() => false)
    await expect(permissions.answer(kleronMcp('tc20'), 20)).resolves.toEqual(selected('reject'))
    expect(seen[0]).toMatchObject({
      tool: 'kleron_kanban_move_card',
      mcp: { server: 'kleron', tool: 'kleron_kanban_move_card' },
      toolUseId: 'tc20'
    })
    expect(logs).toContain('permission-gate-denied')
    expect(logs).not.toContain('permission-kleron-mcp')
  })

  it('allows once with no card what the gate and Kleron’s policy both allow', async () => {
    const { permissions, events, state } = gated(() => true)
    seedWrite(state, 'tc21', join(ws, 'ok.txt'))
    await expect(permissions.answer(request('tc21'), 21)).resolves.toEqual(selected('accept'))
    expect(events).toEqual([])
  })

  it('still lets Kleron’s workspace policy refuse what the gate allowed', async () => {
    const { permissions, state } = gated(() => true)
    seedWrite(state, 'tc22', join(base, 'outside.txt'))
    await expect(permissions.answer(request('tc22'), 22)).resolves.toEqual(selected('reject'))
  })
})
