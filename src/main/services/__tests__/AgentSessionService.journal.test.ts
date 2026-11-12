import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

// A reloaded renderer replays the active turn from main's TurnJournal. Stop
// closes the turn's bubble, so the stopped turn must not be replayable: its
// closing turn:end may never arrive (Claude drops an interrupted turn's events).

const listeners = vi.hoisted(() => [] as Array<(channel: string, args: unknown[]) => void>)
vi.mock('../windowBroadcast', () => ({
  broadcast: () => {},
  onBroadcast: (fn: (channel: string, args: unknown[]) => void) => {
    listeners.push(fn)
    return () => {}
  }
}))
const claude = vi.hoisted(() => ({
  start: vi.fn(async () => 'stream:conv'),
  interrupt: vi.fn(),
  isAlive: () => true
}))
vi.mock('../ClaudeStreamSession', () => ({ claudeStreamSessionService: claude }))
vi.mock('../../adapters/codex/session', () => ({ codexExecSession: {} }))
vi.mock('../../adapters/cursor/session', () => ({ cursorExecSession: {} }))
vi.mock('../../adapters/http-agentic/session', () => ({ httpAgenticSession: {} }))
vi.mock('../../adapters/antigravity/session', () => ({ antigravitySession: {} }))
vi.mock('../../adapters/kiro/session', () => ({ kiroAcpSession: {} }))

const { AgentSessionService } = await import('../AgentSessionService')

const event = (type: string): StreamEvent =>
  ({ type, agentId: 'stream:conv', timestamp: 0, message: '' }) as StreamEvent
const publish = (events: StreamEvent[]): void => {
  for (const fn of listeners) fn('parser:event', [events])
}

describe('AgentSessionService turn journal', () => {
  it('forgets the active turn on interrupt', async () => {
    const service = new AgentSessionService()
    await service.start({ conversationId: 'conv', cwd: '/tmp' })
    publish([event('turn:start'), event('agent:reasoning')])
    expect(service.getActiveTurn('conv')).not.toBeNull()

    service.interrupt('conv')

    expect(claude.interrupt).toHaveBeenCalled()
    expect(service.getActiveTurn('conv')).toBeNull()
  })
})
