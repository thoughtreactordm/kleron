import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeProc extends EventEmitter {
  args: string[]
  env: Record<string, string | undefined>
  stdout: EventEmitter
  stderr: EventEmitter
  stdin: EventEmitter & { written: string[]; write: (data: string) => boolean; end: () => void }
  kill: () => boolean
}

const state = vi.hoisted(() => ({
  procs: [] as FakeProc[],
  broadcasts: [] as Array<{ channel: string; args: unknown[] }>,
  openGateHook: vi.fn(),
  binding: vi.fn<(root: string, id: string) => unknown>(() => null),
  hookClose: vi.fn()
}))

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  spawn: (_cmd: string, args: string[], opts?: { env?: Record<string, string | undefined> }) => {
    const stdin = Object.assign(new EventEmitter(), {
      written: [] as string[],
      write(data: string) {
        stdin.written.push(data)
        return true
      },
      end: () => {}
    })
    const proc = Object.assign(new EventEmitter(), {
      args: [...args],
      env: opts?.env ?? {},
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin,
      kill: () => true
    })
    state.procs.push(proc)
    return proc
  }
}))
vi.mock('../windowBroadcast', () => ({
  broadcast: (channel: string, ...args: unknown[]) => void state.broadcasts.push({ channel, args }),
  queueBroadcast: (channel: string, item: unknown) =>
    void state.broadcasts.push({ channel, args: [[item]] }),
  queueBroadcastText: (channel: string, id: string, data: string) =>
    void state.broadcasts.push({ channel, args: [{ id, data }] }),
  onBroadcast: () => () => {}
}))
vi.mock('../SettingsService', () => ({
  settingsService: {
    get: (key: string) =>
      key === 'chat.claudeSessionIdleTimeoutMinutes'
        ? 30
        : key === 'kanban.blockShellChecks'
          ? true
          : false
  }
}))
vi.mock('../KleronMcpService', () => ({
  kleronMcpService: { revoke: () => {}, revokeByConversation: () => {} }
}))
vi.mock('../projectState', () => ({
  getWorkspaceSteer: () => null,
  getPmRoot: () => '/proj',
  pmRootOfLiveRoot: () => '/proj'
}))
vi.mock('../chatDbRouting', () => ({
  chatDbRouter: { isHubChat: () => false, spaceRootOf: () => '/proj' }
}))
vi.mock('../TaskWorktreeService', () => ({
  getBindingForConversation: (root: string, id: string) => state.binding(root, id)
}))
vi.mock('../checks/checksFile', () => ({
  readChecks: () => ({
    status: 'ok',
    checks: [{ name: 'lint', command: 'npm run lint' }]
  })
}))
vi.mock('../sessionStop', () => ({ recordSessionStop: () => {} }))
vi.mock('../../kleron-tools/modeSteer', () => ({
  currentExperienceModeSteer: () => null,
  sessionSteer: () => null
}))
vi.mock('../../preview/previewTarget', () => ({
  describePreviewTarget: () => '',
  getPreviewTargetRoot: () => null
}))
vi.mock('../gateHook', () => ({
  openGateHook: (opts: unknown) => state.openGateHook(opts)
}))

const { ClaudeStreamSessionService } = await import('../ClaudeStreamSession')
const { getAdapter } = await import('../../../shared/adapters')

const tick = (): Promise<void> => new Promise((r) => setImmediate(r))

beforeEach(() => {
  state.procs.length = 0
  state.broadcasts.length = 0
  state.openGateHook.mockReset()
  state.binding.mockReset().mockReturnValue(null)
  state.hookClose.mockReset()
})

afterEach(() => {
  state.procs.length = 0
  state.broadcasts.length = 0
})

describe('ClaudeStreamSession fail-open shell check hook (WS70-4)', () => {
  it('attaches PreToolUse --settings hook without disrupting interactive permission cards', async () => {
    let answerFn: ((wire: string, payload: unknown) => string) | undefined
    const settingsArgs = getAdapter('claude').shellGate.buildArgs!({
      command: (wire) => `"node" "shell-gate.cjs" ${wire}`,
      hookDir: '/tmp/chat-shell-hook',
      scope: 'shell'
    })
    state.openGateHook.mockImplementation(
      async (opts: { answer: (wire: string, payload: unknown) => string }) => {
        answerFn = opts.answer
        return {
          args: settingsArgs,
          env: {
            KLERON_SHELL_GATE_URL: 'http://127.0.0.1:9999/gate',
            KLERON_SHELL_GATE_FAIL_OPEN: '1',
            ELECTRON_RUN_AS_NODE: '1'
          },
          invocation: { command: () => 'cmd', hookDir: '/tmp/chat-shell-hook', scope: 'shell' },
          scriptPath: '/tmp/chat-shell-hook/shell-gate.cjs',
          close: state.hookClose
        }
      }
    )

    const service = new ClaudeStreamSessionService()
    await service.start({ conversationId: 'conv-1', cwd: '/proj' })
    const proc = state.procs[0]

    expect(state.openGateHook).toHaveBeenCalledWith(
      expect.objectContaining({
        brand: 'claude',
        scope: 'shell',
        failOpen: true,
        dirName: 'chat-shell-hook'
      })
    )
    const idx = proc.args.indexOf('--settings')
    expect(idx).toBeGreaterThan(-1)
    expect(JSON.parse(proc.args[idx + 1]).hooks.PreToolUse[0].matcher).toBe('Bash|PowerShell')
    expect(proc.env).toMatchObject({
      KLERON_SHELL_GATE_URL: 'http://127.0.0.1:9999/gate',
      KLERON_SHELL_GATE_FAIL_OPEN: '1'
    })

    // Interactive permission cards still reach the renderer and accept user replies.
    proc.stdout.emit(
      'data',
      Buffer.from(
        JSON.stringify({
          type: 'control_request',
          request_id: 'req-1',
          request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } }
        }) + '\n'
      )
    )
    await tick()
    const cards = state.broadcasts
      .filter((b) => b.channel === 'parser:event')
      .flatMap((b) => b.args[0] as Array<{ type: string }>)
      .filter((e) => e.type === 'agent:permission-request')
    expect(cards).toHaveLength(1)
    expect(service.respondToPermission('conv-1', { requestId: 'req-1', behavior: 'allow' })).toBe(
      true
    )

    // Call-time binding check: unbound allows, bound blocks configured check, narrowed allows.
    state.binding.mockReturnValue(null)
    expect(
      answerFn!('pretooluse-hook', { tool_name: 'Bash', tool_input: { command: 'npm run lint' } })
    ).toBe('')
    state.binding.mockReturnValue({ cardId: 'card-1' })
    const denied = JSON.parse(
      answerFn!('pretooluse-hook', {
        tool_name: 'PowerShell',
        tool_input: { command: 'npm run lint' }
      })
    )
    expect(denied.hookSpecificOutput).toMatchObject({
      permissionDecision: 'deny',
      permissionDecisionReason: expect.stringContaining('kleron_run_checks')
    })
    expect(
      answerFn!('pretooluse-hook', {
        tool_name: 'Bash',
        tool_input: { command: 'npx vitest run src/foo.test.ts' }
      })
    ).toBe('')

    service.stop('conv-1', 'model-switch')
    proc.emit('close', 0, null)
    expect(state.hookClose).toHaveBeenCalledTimes(1)
  })

  it('fails open and launches normally when hook setup returns null', async () => {
    state.openGateHook.mockResolvedValueOnce(null)
    const service = new ClaudeStreamSessionService()
    await service.start({ conversationId: 'conv-fo', cwd: '/proj' })
    const proc = state.procs[0]
    expect(proc.args).not.toContain('--settings')
    expect(proc.env.KLERON_SHELL_GATE_URL).toBeUndefined()
    expect(service.isAlive('conv-fo')).toBe(true)
    service.stop('conv-fo', 'model-switch')
  })
})
