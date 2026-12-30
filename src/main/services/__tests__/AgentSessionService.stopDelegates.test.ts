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
    cancelAll: vi.fn(() => ({ cancelled: [], alreadyFinished: [] })),
    clearConversation: vi.fn(),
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
vi.mock('../delegate', () => ({
  delegateJobService: {
    cancelAll: h.cancelAll,
    clearConversation: h.clearConversation,
    sessionStarted: vi.fn()
  }
}))

import { AgentSessionService } from '../AgentSessionService'

const STOPPED = 'Cancelled because you stopped the chat.'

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
      expect(h.cancelAll).toHaveBeenCalledWith('c1', 'all', STOPPED)
    }
  )

  it("'cancel-queued' cancels only the jobs still waiting for a slot", async () => {
    h.getSetting.mockImplementation(() => 'cancel-queued')
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', brand: 'claude' } as never)
    svc.interrupt('c1', { endCommands: true })
    expect(h.cancelAll).toHaveBeenCalledTimes(1)
    expect(h.cancelAll).toHaveBeenCalledWith('c1', 'queued', STOPPED)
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
      ['c1', 'all', STOPPED],
      ['c1', 'all', STOPPED]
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

describe('AgentSessionService.stop — delegates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.getSetting.mockImplementation(() => 'cancel-all')
  })

  it.each([
    'model-switch',
    'fafo-change',
    'worktree-lost',
    'error-reap',
    'idle',
    'superseded'
  ] as const)('ending a session for %s leaves its delegates running', async (reason) => {
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', brand: 'claude' } as never)
    svc.stop('c1', reason)
    expect(h.claude.stop).toHaveBeenCalledWith('c1', reason)
    expect(h.cancelAll).not.toHaveBeenCalled()
    expect(h.clearConversation).not.toHaveBeenCalled()
  })

  it.each(['cleared', 'retry'] as const)('%s follows the setting', (reason) => {
    const svc = new AgentSessionService()
    h.getSetting.mockImplementation(() => 'keep')
    svc.stop('c1', reason)
    expect(h.cancelAll).not.toHaveBeenCalled()
    h.getSetting.mockImplementation(() => 'cancel-queued')
    svc.stop('c1', reason)
    expect(h.cancelAll).toHaveBeenCalledWith('c1', 'queued', expect.stringContaining('Cancelled'))
  })

  it('deleting a chat cancels its delegates with no live session, whatever the setting', () => {
    h.getSetting.mockImplementation(() => 'keep')
    new AgentSessionService().stop('never-started', 'deleted')
    expect(h.cancelAll).toHaveBeenCalledWith(
      'never-started',
      'all',
      'Cancelled because its chat was deleted.'
    )
    expect(h.clearConversation).toHaveBeenCalledWith('never-started')
  })

  it('a closed space cancels the delegates of every chat in it, live or not', async () => {
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'live', brand: 'claude' } as never)
    await svc.start({ conversationId: 'dead', brand: 'openai' } as never)
    h.codex.isAlive.mockReturnValueOnce(false)
    expect(svc.stopWhere(() => true)).toEqual(['live'])
    expect(h.cancelAll.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['live', 'dead'])
  })
})
