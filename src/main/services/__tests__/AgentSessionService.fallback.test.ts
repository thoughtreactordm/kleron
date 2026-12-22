import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const impl = (): Record<string, ReturnType<typeof vi.fn>> => ({
    start: vi.fn(async () => 'stream:c1'),
    sendUser: vi.fn(() => true),
    interrupt: vi.fn(),
    setPermissionMode: vi.fn(() => true),
    respondToPermission: vi.fn(() => true),
    stop: vi.fn(),
    isAlive: vi.fn(() => true),
    getSessionId: vi.fn(() => 'sess-1'),
    stopAll: vi.fn()
  })
  return {
    claude: impl(),
    codex: impl(),
    cursor: impl(),
    http: impl(),
    antigravity: impl(),
    kiro: impl(),
    getSetting: vi.fn((): unknown => 'claude-sonnet'),
    cachedCapabilities: vi.fn((): unknown => null),
    cachedModelNames: vi.fn((): string[] | null => null)
  }
})

vi.mock('../SettingsService', () => ({ settingsService: { get: h.getSetting } }))
vi.mock('../CapabilityService', () => ({ cachedCapabilities: h.cachedCapabilities }))
vi.mock('../OllamaService', () => ({
  ollamaService: { cachedModelNames: h.cachedModelNames }
}))
vi.mock('../ClaudeStreamSession', () => ({ claudeStreamSessionService: h.claude }))
// The production singleton picks App Server by `codexTransport()`; hand it the same fake.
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
vi.mock('../windowBroadcast', () => ({
  onBroadcast: () => () => {},
  broadcast: () => {},
  queueBroadcast: () => {}
}))
vi.mock('../delegate', () => ({
  delegateJobService: { cancelAll: vi.fn(), sessionStarted: vi.fn() }
}))

import { AgentSessionService, agentSessionService } from '../AgentSessionService'

describe('AgentSessionService — brand fallback & unknown conversations', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.getSetting.mockImplementation(() => 'claude-sonnet')
    h.cachedCapabilities.mockReturnValue(null)
    h.cachedModelNames.mockReturnValue(null)
  })

  it.each([undefined, 'legacy-thread'])(
    'keeps production Codex on exec through rollback (resume %s)',
    async (resumeSessionId) => {
      const conversationId = resumeSessionId ?? 'fresh'
      await agentSessionService.start({
        conversationId,
        cwd: '/tmp',
        brand: 'openai',
        resumeSessionId
      })
      expect(h.codex.start).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ conversationId, resumeSessionId })
      )
      expect(agentSessionService.sendUser(conversationId, 'hello')).toBe(true)
      expect(h.codex.sendUser).toHaveBeenCalledTimes(1)
      agentSessionService.stop(conversationId, 'model-switch')
    }
  )

  it('does not route unknown conversations to claudeStreamSessionService', () => {
    const svc = new AgentSessionService()
    expect(svc.isAlive('never-started')).toBe(false)
    expect(svc.sendUser('never-started', 'hi')).toBe(false)
    expect(svc.getSessionId('never-started')).toBeUndefined()
    expect(svc.setPermissionMode('never-started', 'default')).toBe(false)
    svc.interrupt('never-started')
    svc.stop('never-started', 'model-switch')
    expect(h.claude.isAlive).not.toHaveBeenCalled()
    expect(h.claude.sendUser).not.toHaveBeenCalled()
    expect(h.claude.interrupt).not.toHaveBeenCalled()
    expect(h.claude.stop).not.toHaveBeenCalled()
  })

  it('starts on an available non-Claude CLI when brand is omitted and Claude CLI is absent', async () => {
    h.cachedCapabilities.mockReturnValue({
      'cli.claude': { available: false },
      'cli.codex': { available: true },
      'cli.cursor': { available: false },
      'cli.kiro': { available: false }
    })
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', cwd: '/tmp' })
    expect(h.codex.start).toHaveBeenCalledTimes(1)
    expect(h.claude.start).not.toHaveBeenCalled()
    expect(svc.getAgent('c1')?.brand).toBe('openai')
  })

  it('honors chat.defaultModel when brand is omitted', async () => {
    h.getSetting.mockImplementation(() => 'cursor-composer-2.5')
    h.cachedCapabilities.mockReturnValue({
      'cli.claude': { available: true },
      'cli.cursor': { available: true }
    })
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', cwd: '/tmp' })
    expect(h.cursor.start).toHaveBeenCalledTimes(1)
    expect(svc.getAgent('c1')?.brand).toBe('cursor')
  })

  it('throws when brand is omitted and no provider is available', async () => {
    h.cachedCapabilities.mockReturnValue({
      'cli.claude': { available: false },
      'cli.codex': { available: false },
      'cli.cursor': { available: false },
      'cli.kiro': { available: false }
    })
    h.cachedModelNames.mockReturnValue([])
    const svc = new AgentSessionService()
    await expect(svc.start({ conversationId: 'c1', cwd: '/tmp' })).rejects.toThrow(
      /no installed CLI or Ollama provider is available/
    )
  })

  it('throws on an unsupported brand instead of falling through to Claude', async () => {
    const svc = new AgentSessionService()
    await expect(
      svc.start({ conversationId: 'c1', cwd: '/tmp', brand: 'bogus' as never })
    ).rejects.toThrow(/Unsupported agent brand/)
    expect(h.claude.start).not.toHaveBeenCalled()
  })

  it('records and returns the FAFO flag the session was started with', async () => {
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', cwd: '/tmp', brand: 'claude', fafo: true })
    expect(svc.getAgent('c1')).toEqual({ brand: 'claude', model: undefined, fafo: true })

    await svc.start({ conversationId: 'c1', cwd: '/tmp/wt', brand: 'claude', fafo: false })
    expect(svc.getAgent('c1')).toEqual({ brand: 'claude', model: undefined, fafo: false })
  })
})
