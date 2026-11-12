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
    cancelAll: vi.fn()
  }
})

vi.mock('../ClaudeStreamSession', () => ({ claudeStreamSessionService: h.claude }))
vi.mock('../../adapters/codex/session', () => ({ codexExecSession: h.codex }))
vi.mock('../../adapters/cursor/session', () => ({ cursorExecSession: h.cursor }))
vi.mock('../../adapters/http-agentic/session', () => ({ httpAgenticSession: h.http }))
vi.mock('../../adapters/antigravity/session', () => ({ antigravitySession: h.antigravity }))
vi.mock('../../adapters/kiro/session', () => ({ kiroAcpSession: h.kiro }))
vi.mock('../windowBroadcast', () => ({ onBroadcast: () => () => {} }))
vi.mock('../delegate', () => ({ delegateJobService: { cancelAll: h.cancelAll } }))

import { AgentSessionService } from '../AgentSessionService'

describe('AgentSessionService.interrupt — delegates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(['claude', 'antigravity', 'openai', 'ollama'] as const)(
    "the user's Stop on a %s chat interrupts the turn and cancels its delegates",
    async (brand) => {
      const svc = new AgentSessionService()
      await svc.start({ conversationId: 'c1', brand } as never)
      svc.interrupt('c1', { endCommands: true })
      expect(h.cancelAll).toHaveBeenCalledTimes(1)
      expect(h.cancelAll).toHaveBeenCalledWith('c1')
    }
  )

  it('pushing a queued message (no endCommands) leaves delegates running', async () => {
    const svc = new AgentSessionService()
    await svc.start({ conversationId: 'c1', brand: 'claude' } as never)
    svc.interrupt('c1')
    svc.interrupt('c1', { endCommands: false })
    expect(h.claude.interrupt).toHaveBeenCalledTimes(2)
    expect(h.cancelAll).not.toHaveBeenCalled()
  })
})
