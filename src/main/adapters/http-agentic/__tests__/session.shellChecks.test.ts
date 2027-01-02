import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeAllSpaces, showOnlyFolder } from '../../../services/__tests__/spaceFixtures'
import type { ToolCall } from '../request'
import type { ToolResult } from '../tools/coreTools'

const h = vi.hoisted(() => ({
  command: 'npm run lint',
  call: undefined as { name: string; input: object } | undefined,
  results: [] as { content: string; isError: boolean }[],
  permissionCalls: 0,
  bindings: new Map<string, string>(),
  blockShellChecks: true
}))

vi.mock('../../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => {
      if (key === 'chat.claudeSessionIdleTimeoutMinutes') return 30
      if (key === 'agents.planFlow.enabled') return true
      if (key === 'kanban.blockShellChecks') return h.blockShellChecks
      return false
    }
  }
}))
vi.mock('../../../services/TaskWorktreeService', () => ({
  getBindingForConversation: (pmRoot: string, conversationId: string) => {
    const taskId = h.bindings.get(`${pmRoot}::${conversationId}`)
    return taskId
      ? { taskId, worktreeId: null, conversationId, createdAt: '2026-01-01T00:00:00Z' }
      : null
  }
}))
vi.mock('../../../services/requestKleronDecision', () => ({
  requestKleronDecision: async () => {
    h.permissionCalls++
    return { requestId: 'req-1', behavior: 'deny', message: 'Denied by user' }
  }
}))
vi.mock('../../../services/secretsHost', () => ({ secretsReady: () => Promise.resolve() }))
vi.mock('../../../services/windowBroadcast', () => ({
  broadcast: () => {},
  queueBroadcast: () => {},
  queueBroadcastText: () => {},
  onBroadcast: () => () => {}
}))
vi.mock('../../../services/KleronMcpInteractionBroker', () => ({
  kleronMcpInteractionBroker: {
    hasPendingFor: () => false,
    cancelByConversation: () => {}
  }
}))
vi.mock('../../../kleron-tools/modeSteer', () => ({ sessionSteer: () => null }))
vi.mock('../capabilities', () => ({
  resolveModelCapabilities: async () => ({
    capabilities: {
      nativeInteractionTools: false,
      mcp: 'none',
      planFlow: 'emulated',
      multiTurn: 'prompt-replay',
      permissionModes: ['default', 'auto', 'plan'],
      taskSource: 'mcp',
      usesMarkerFallback: false,
      sessionResume: true,
      liveSteer: true,
      steerBetweenTools: true
    },
    visionInput: true
  }),
  toolLessCapabilities: () => ({
    nativeInteractionTools: false,
    mcp: 'none',
    planFlow: 'none',
    multiTurn: 'prompt-replay',
    permissionModes: ['default', 'auto'],
    taskSource: 'none',
    usesMarkerFallback: true
  })
}))
vi.mock('../providers/resolve', () => ({
  resolveProvider: () => ({
    id: 'openrouter',
    baseUrl: () => 'https://openrouter.ai/api/v1',
    authHeaders: () => ({}),
    chatPath: '/chat/completions',
    buildBody: () => ({}),
    parseStreamChunk: () => ({}),
    probeModel: async () => ({ tools: true, vision: true }),
    listModels: async () => []
  })
}))
vi.mock('../checkpointStore', () => ({
  loadForResume: () => null,
  saveCheckpoint: () => null,
  editCheckpoint: () => null,
  latestCheckpointId: () => null,
  summarizeCheckpoint: async () => null,
  recordCheckpoint: () => {}
}))
vi.mock('../loop', () => ({
  runLoop: async (args: { runTool(call: ToolCall): Promise<ToolResult> }) => {
    const { content, isError } = await args.runTool({
      id: `call-${h.results.length + 1}`,
      type: 'function',
      function: {
        name: h.call?.name ?? 'bash',
        arguments: JSON.stringify(h.call?.input ?? { command: h.command })
      }
    })
    h.results.push({ content, isError })
    return { stop: 'answered', finalThinkingChars: 0, iterations: 1 }
  }
}))

const { HttpAgenticSession } = await import('../session')

describe('HttpAgenticSession: calls refused before the permission card', () => {
  const session = new HttpAgenticSession()
  let pmRoot: string

  beforeAll(() => {
    pmRoot = mkdtempSync(join(tmpdir(), 'kleron-http-checks-'))
    mkdirSync(join(pmRoot, '.kleron'), { recursive: true })
    writeFileSync(
      join(pmRoot, '.kleron', 'checks.json'),
      JSON.stringify({
        version: 1,
        checks: [
          { name: 'lint', command: 'npm run lint' },
          { name: 'test', command: 'npm run test:run -- --reporter=json' }
        ]
      })
    )
  })

  afterAll(() => {
    rmSync(pmRoot, { recursive: true, force: true })
  })

  beforeEach(() => {
    h.results.length = 0
    h.permissionCalls = 0
    h.bindings.clear()
    h.blockShellChecks = true
    h.command = 'npm run lint'
    h.call = undefined
    showOnlyFolder(pmRoot)
  })

  afterEach(() => {
    session.stopAll()
    closeAllSpaces()
  })

  it('blocks configured checks before prompting the user and tracks mid-session card binding', async () => {
    await session.start({
      conversationId: 'http-conv-1',
      cwd: pmRoot,
      projectRoot: pmRoot,
      brand: 'openrouter',
      model: 'test-model'
    })

    // 1. Unbound chat → reaches the normal permission card (not blocked by C7)
    session.sendUser('http-conv-1', 'run lint')
    await vi.waitFor(() => expect(h.results).toHaveLength(1))
    expect(h.permissionCalls).toBe(1)
    expect(h.results[0].content).toBe('Denied by user')

    // 2. Chat binds a card mid-session → blocked BEFORE permission card
    h.bindings.set(`${pmRoot}::http-conv-1`, 'card-1')
    session.sendUser('http-conv-1', 'run lint again')
    await vi.waitFor(() => expect(h.results).toHaveLength(2))
    expect(h.permissionCalls).toBe(1) // no permission prompt shown
    expect(h.results[1].isError).toBe(true)
    expect(h.results[1].content).toContain('kleron_run_checks')
    expect(h.results[1].content).toContain('kleron_task_in_review')

    // 3. Narrowed test run stays allowed (reaches permission card)
    h.command = 'npm run test:run -- src/foo.test.ts'
    session.sendUser('http-conv-1', 'run one test')
    await vi.waitFor(() => expect(h.results).toHaveLength(3))
    expect(h.permissionCalls).toBe(2)

    // 4. Chat unbinds the card mid-session → full check reaches permission card again
    h.command = 'npm run lint'
    h.bindings.delete(`${pmRoot}::http-conv-1`)
    session.sendUser('http-conv-1', 'run lint after unbind')
    await vi.waitFor(() => expect(h.results).toHaveLength(4))
    expect(h.permissionCalls).toBe(3)
  })
  it('refuses a write or edit that must fail before it asks for permission', async () => {
    const path = 'big.txt'
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')
    writeFileSync(join(pmRoot, path), lines)
    await session.start({
      conversationId: 'http-conv-2',
      cwd: pmRoot,
      projectRoot: pmRoot,
      brand: 'openrouter',
      model: 'test-model'
    })
    const send = async (name: string, input: object): Promise<string> => {
      h.call = { name, input }
      const before = h.results.length
      session.sendUser('http-conv-2', 'go')
      await vi.waitFor(() => expect(h.results).toHaveLength(before + 1))
      return h.results[before].content
    }

    expect(await send('write_file', { path, content: 'line 1' })).toContain('Refused')
    expect(await send('write_file', { path })).toContain("'content' is required")
    expect(await send('edit_file', { path, old_string: 'lime 7', new_string: 'x' })).toContain(
      'old_string not found'
    )
    expect(h.permissionCalls).toBe(0)

    const rewrite = { path, content: 'line 1', replace_file: true }
    expect(await send('write_file', rewrite)).toBe('Denied by user')
    expect(h.permissionCalls).toBe(1)
  })
})
