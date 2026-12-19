import { beforeEach, describe, expect, it, vi } from 'vitest'

// The user's Stop reaches main as `interrupt(conversationId, { endCommands: true })`
// for every brand; it must also cancel that conversation's kleron_delegate jobs.
// Pushing a queued message interrupts without `endCommands` and must not.

const h = vi.hoisted(() => {
  const impl = (): Record<string, ReturnType<typeof vi.fn>> => ({
    start: vi.fn(async () => 'session'),
    interrupt: vi.fn(),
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
    cancelAll: vi.fn(),
    getSetting: vi.fn((): unknown => 'cancel-all')
  }
})

vi.mock('../SettingsService', () => ({ settingsService: { get: h.getSetting } }))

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
vi.mock('../delegate', () => ({ delegateJobService: { cancelAll: h.cancelAll } }))

import { AgentSessionService } from '../AgentSessionService'

describe('AgentSessionService.interrupt — delegates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.getSetting.mockImplementation(() => 'cancel-all')
  })

  it.each(['claude', 'antigravity', 'openai', 'ollama'] as const)(
    "the user's Stop on a %s chat interrupts the turn and cancels its delegates",
    async (brand) => {
      const svc = new AgentSessionService()
      await svc.start({ conversationId: 'c1', brand } as never)
      svc.interrupt('c1', { endCommands: true })
      expect(h.getSetting).toHaveBeenCalledWith('agents.delegator.onStop')
      expect(h.cancelAll).toHaveBeenCalledTimes(1)
      expect(h.cancelAll).toHaveBeenCalledWith('c1', 'all')
    }
  )

  it("'cancel-queued' cancels only the jobs still waiting for a slot", async () => {
    h.getSetting.mockImplementation(() => 'cancel-queued')
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', brand: 'claude' } as never)
    svc.interrupt('c1', { endCommands: true })
    expect(h.cancelAll).toHaveBeenCalledTimes(1)
    expect(h.cancelAll).toHaveBeenCalledWith('c1', 'queued')
  })

  it("'keep' interrupts the turn and leaves every delegate alone", async () => {
    h.getSetting.mockImplementation(() => 'keep')
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', brand: 'claude' } as never)
    svc.interrupt('c1', { endCommands: true })
    expect(h.claude.interrupt).toHaveBeenCalledTimes(1)
    expect(h.cancelAll).not.toHaveBeenCalled()
  })

  it('an unknown or unreadable policy falls back to cancelling all', async () => {
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', brand: 'claude' } as never)
    h.getSetting.mockImplementation(() => 'sometimes')
    svc.interrupt('c1', { endCommands: true })
    h.getSetting.mockImplementation(() => {
      throw new Error('settings not loaded')
    })
    svc.interrupt('c1', { endCommands: true })
    expect(h.cancelAll.mock.calls).toEqual([
      ['c1', 'all'],
      ['c1', 'all']
    ])
  })

  it('pushing a queued message (no endCommands) leaves delegates running', async () => {
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', brand: 'claude' } as never)
    svc.interrupt('c1')
    svc.interrupt('c1', { endCommands: false })
    expect(h.claude.interrupt).toHaveBeenCalledTimes(2)
    expect(h.cancelAll).not.toHaveBeenCalled()
  })
})
