import { beforeEach, describe, expect, it, vi } from 'vitest'

// AH9: AgentSessionService.start() must tear down a live session on a prior
// brand (reason 'model-switch') before spawning a new brand for the same
// conversationId, preventing orphaned CLI/ACP processes from writing to
// `stream:<conversationId>`.

const h = vi.hoisted(() => {
  const makeImpl = (): Record<string, ReturnType<typeof vi.fn>> => ({
    start: vi.fn(async () => 'session'),
    interrupt: vi.fn(),
    stop: vi.fn(),
    isAlive: vi.fn(() => true),
    stopAll: vi.fn()
  })
  return {
    claude: makeImpl(),
    codex: makeImpl(),
    cursor: makeImpl(),
    http: makeImpl(),
    antigravity: makeImpl(),
    kiro: makeImpl(),
    muse: makeImpl(),
    cancelAll: vi.fn(() => ({ cancelled: [], alreadyFinished: [] })),
    clearConversation: vi.fn()
  }
})

vi.mock('../SettingsService', () => ({ settingsService: { get: vi.fn(() => 'cancel-all') } }))
vi.mock('../ClaudeStreamSession', () => ({ claudeStreamSessionService: h.claude }))
vi.mock('../../adapters/codex/appServerSession', () => ({
  CodexAppServerSession: function CodexAppServerSession() {
    return h.codex
  }
}))
vi.mock('../../adapters/codex/session', () => ({ codexExecSession: h.codex }))
vi.mock('../../adapters/cursor/session', () => ({ cursorExecSession: h.cursor }))
vi.mock('../../adapters/http-agentic/session', () => ({ httpAgenticSession: h.http }))
vi.mock('../../adapters/antigravity/agySession', () => ({ agyAcpChat: h.antigravity }))
vi.mock('../../adapters/kiro/session', () => ({ kiroAcpSession: h.kiro }))
vi.mock('../../adapters/muse/session', () => ({ museAcpSession: h.muse }))
vi.mock('../windowBroadcast', () => ({
  onBroadcast: () => () => {},
  broadcast: () => {},
  queueBroadcast: () => {}
}))
vi.mock('../delegate', () => ({
  delegateJobService: {
    cancelAll: h.cancelAll,
    clearConversation: h.clearConversation,
    sessionStarted: vi.fn()
  }
}))

import { AgentSessionService } from '../AgentSessionService'

describe('AgentSessionService.start — cross-brand teardown (AH9)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.claude.isAlive.mockReturnValue(true)
    h.codex.isAlive.mockReturnValue(true)
    h.kiro.isAlive.mockReturnValue(true)
    h.http.isAlive.mockReturnValue(true)
  })

  it('stops a live session on brand A with model-switch before starting brand B', async () => {
    const order: string[] = []
    h.claude.stop.mockImplementation(() => order.push('claude:stop'))
    h.codex.start.mockImplementation(async () => {
      order.push('codex:start')
      return 'codex-session'
    })

    const svc = new AgentSessionService()
    await svc.start({
      conversationId: 'conv-1',
      brand: 'claude',
      model: 'claude-sonnet-4-6',
      cwd: '/repo'
    })
    await svc.start({ conversationId: 'conv-1', brand: 'openai', model: 'gpt-5.4', cwd: '/repo' })

    expect(h.claude.stop).toHaveBeenCalledTimes(1)
    expect(h.claude.stop).toHaveBeenCalledWith('conv-1', 'model-switch')
    expect(order).toEqual(['claude:stop', 'codex:start'])
    // 'model-switch' keeps delegates running.
    expect(h.cancelAll).not.toHaveBeenCalled()
    expect(svc.getAgent('conv-1')).toMatchObject({ brand: 'openai', model: 'gpt-5.4' })
  })

  it('does not call stop when the prior brand session is already dead', async () => {
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'conv-1', brand: 'claude', cwd: '/repo' })
    h.claude.isAlive.mockReturnValue(false)

    await svc.start({ conversationId: 'conv-1', brand: 'kiro', cwd: '/repo' })

    expect(h.claude.stop).not.toHaveBeenCalled()
    expect(h.kiro.start).toHaveBeenCalledTimes(1)
    expect(svc.getAgent('conv-1')).toMatchObject({ brand: 'kiro' })
  })

  it('does not call stop on a same-brand start', async () => {
    const svc = new AgentSessionService()
    await svc.start({
      conversationId: 'conv-1',
      brand: 'claude',
      model: 'claude-sonnet-4-6',
      cwd: '/repo'
    })
    await svc.start({
      conversationId: 'conv-1',
      brand: 'claude',
      model: 'claude-opus-4-6',
      cwd: '/repo'
    })

    expect(h.claude.stop).not.toHaveBeenCalled()
    expect(h.claude.start).toHaveBeenCalledTimes(2)
    expect(svc.getAgent('conv-1')).toMatchObject({ brand: 'claude', model: 'claude-opus-4-6' })
  })

  it('does not tear down brand A if starting brand B fails validation', async () => {
    const svc = new AgentSessionService()
    await svc.start({
      conversationId: 'conv-1',
      brand: 'claude',
      model: 'claude-sonnet-4-6',
      cwd: '/repo'
    })

    await expect(
      svc.start({
        conversationId: 'conv-1',
        brand: 'cursor',
        cwd: '/repo',
        permissionHandler: vi.fn()
      })
    ).rejects.toThrow("cursor sessions can't route permission requests to a handler")

    expect(h.claude.stop).not.toHaveBeenCalled()
    expect(svc.getAgent('conv-1')).toMatchObject({ brand: 'claude', model: 'claude-sonnet-4-6' })
  })

  it('stops an active HTTP brand session when switching to another HTTP brand', async () => {
    const order: string[] = []
    h.http.stop.mockImplementation(() => order.push('http:stop'))
    h.http.start.mockImplementation(async () => {
      order.push('http:start')
      return 'http-session'
    })

    const svc = new AgentSessionService()
    await svc.start({
      conversationId: 'conv-1',
      brand: 'ollama',
      model: 'gemma4:latest',
      cwd: '/repo'
    })
    order.length = 0

    await svc.start({
      conversationId: 'conv-1',
      brand: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
      cwd: '/repo'
    })

    expect(h.http.stop).toHaveBeenCalledWith('conv-1', 'model-switch')
    expect(order).toEqual(['http:stop', 'http:start'])
    expect(svc.getAgent('conv-1')).toMatchObject({
      brand: 'openrouter',
      model: 'anthropic/claude-sonnet-4'
    })
  })
})
