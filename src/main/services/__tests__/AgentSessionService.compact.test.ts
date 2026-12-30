import { beforeEach, describe, expect, it, vi } from 'vitest'

// `chat:compact`: slash brands send `/compact [focus]` as a turn, Codex App Server sends a native
// compact request, HTTP brands run Kleron's own checkpoint compactor with the focus, and brands
// without manual compaction refuse with a reason. Every request is logged.

const h = vi.hoisted(() => {
  const impl = (): Record<string, ReturnType<typeof vi.fn>> => ({
    start: vi.fn(async () => 'session'),
    sendUser: vi.fn(() => true),
    compact: vi.fn(() => true),
    stop: vi.fn(),
    isAlive: vi.fn(() => true),
    stopAll: vi.fn()
  })
  return {
    claude: impl(),
    codex: impl(),
    cursor: impl(),
    http: impl(),
    antigravity: impl(),
    kiro: impl(),
    record: vi.fn()
  }
})

vi.mock('../SettingsService', () => ({ settingsService: { get: () => undefined } }))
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
vi.mock('../windowBroadcast', () => ({
  onBroadcast: () => () => {},
  broadcast: () => {},
  queueBroadcast: () => {}
}))
vi.mock('../delegate', () => ({
  delegateJobService: { cancelAll: vi.fn(), sessionStarted: vi.fn() }
}))
vi.mock('../../diagnostics/mainDiagnostics', () => ({
  getDiagnosticsLog: () => ({ record: h.record })
}))

import { AgentSessionService } from '../AgentSessionService'

async function started(brand: string): Promise<AgentSessionService> {
  const svc = new AgentSessionService(h.codex as never)
  await svc.start({ conversationId: 'c1', brand } as never)
  return svc
}

describe('AgentSessionService.compact', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const impl of [h.claude, h.codex, h.cursor, h.http, h.antigravity, h.kiro]) {
      impl.isAlive.mockReturnValue(true)
      impl.sendUser.mockReturnValue(true)
      impl.compact.mockReturnValue(true)
    }
  })

  it.each([
    ['claude', h.claude],
    ['antigravity', h.antigravity]
  ] as const)('forwards /compact with its focus to a live %s session', async (brand, impl) => {
    const svc = await started(brand)
    expect(svc.compact('c1', '  the auth refactor ')).toEqual({ ok: true })
    expect(impl.sendUser).toHaveBeenCalledWith(
      'c1',
      '/compact the auth refactor',
      undefined,
      undefined
    )
    expect(svc.compact('c1')).toEqual({ ok: true })
    expect(impl.sendUser).toHaveBeenLastCalledWith('c1', '/compact', undefined, undefined)
    expect(h.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: 'compaction',
        level: 'info',
        data: expect.objectContaining({ conversationId: 'c1', stage: 'requested', focus: true })
      })
    )
  })

  it('asks Codex App Server for a native compaction, never a /compact prompt', async () => {
    const svc = await started('openai')
    expect(svc.compact('c1', 'ignored')).toEqual({ ok: true })
    expect(h.codex.compact).toHaveBeenCalledWith('c1')
    expect(h.codex.sendUser).not.toHaveBeenCalled()
  })

  it.each(['ollama', 'openrouter', 'vercel-gateway'])(
    "runs Kleron's own compactor with the focus on %s",
    async (brand) => {
      const svc = await started(brand)
      expect(svc.compact('c1', ' the auth bug ')).toEqual({ ok: true })
      expect(h.http.compact).toHaveBeenCalledWith('c1', 'the auth bug')
      expect(h.http.sendUser).not.toHaveBeenCalled()
    }
  )

  it('reports the reason an HTTP session gives for refusing', async () => {
    const svc = await started('ollama')
    h.http.compact.mockReturnValue('This chat has no earlier turns to compact yet.')
    expect(svc.compact('c1')).toEqual({
      ok: false,
      error: 'This chat has no earlier turns to compact yet.'
    })
    h.http.compact.mockReturnValue(false)
    expect(svc.compact('c1').error).toMatch(/still busy/)
  })

  it.each(['kiro', 'cursor'])('refuses on %s, which has no manual compaction', async (brand) => {
    const svc = await started(brand)
    const result = svc.compact('c1')
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/can't compact/)
    for (const impl of [h.kiro, h.cursor, h.http]) expect(impl.sendUser).not.toHaveBeenCalled()
    expect(h.record).toHaveBeenCalledWith(expect.objectContaining({ level: 'warn' }))
  })

  it('refuses without a live session, and when the session is mid-turn', async () => {
    expect(new AgentSessionService(h.codex as never).compact('none').ok).toBe(false)
    const svc = await started('claude')
    h.claude.sendUser.mockReturnValue(false)
    expect(svc.compact('c1')).toEqual({ ok: false, error: 'The agent is still busy with a turn.' })
    h.claude.isAlive.mockReturnValue(false)
    expect(svc.compact('c1').error).toMatch(/no live agent session/)
  })
})
