import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

// A reloaded renderer replays the active turn from main's TurnJournal. Stop
// closes the turn's bubble, so the stopped turn must not be replayable. Claude
// drops a stopped turn's closer when a newer message is sent before it ends,
// so its entry is forgotten at interrupt. Other brands are left as they were.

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
const kiro = vi.hoisted(() => ({
  start: vi.fn(async () => 'stream:conv'),
  interrupt: vi.fn(),
  isAlive: () => true
}))
vi.mock('../ClaudeStreamSession', () => ({ claudeStreamSessionService: claude }))
vi.mock('../../adapters/kiro/session', () => ({ kiroAcpSession: kiro }))
vi.mock('../../adapters/codex/appServerSession', () => ({
  CodexAppServerSession: function CodexAppServerSession() {
    return {}
  }
}))
vi.mock('../../adapters/codex/session', () => ({ codexExecSession: {} }))
vi.mock('../../adapters/cursor/session', () => ({ cursorExecSession: {} }))
vi.mock('../../adapters/http-agentic/session', () => ({ httpAgenticSession: {} }))
vi.mock('../../adapters/antigravity/agySession', () => ({ agyAcpChat: {} }))
// The journal is also what tells main a turn has ended, so it can write the
// reply row itself (R1-10). Mocked to keep the chat db out of this file.
const replies = vi.hoisted(() => ({ onTurnComplete: vi.fn(), onBackgroundCompletion: vi.fn() }))
vi.mock('../turnReplyWriter', () => ({ turnReplyWriter: replies }))

const { AgentSessionService } = await import('../AgentSessionService')

const event = (type: string): StreamEvent =>
  ({ type, agentId: 'stream:conv', timestamp: 0, message: '' }) as StreamEvent
const publish = (events: StreamEvent[]): void => {
  for (const fn of listeners) fn('parser:event', [events])
}

describe('AgentSessionService turn journal', () => {
  it('adds only the live Codex prompt to reload snapshots without journaling it', async () => {
    const prompt = event('agent:permission-request')
    const pendingPermission = vi.fn(() => prompt as StreamEvent | undefined)
    const service = new AgentSessionService({
      ...claude,
      pendingPermission,
      sendUser: () => true,
      setPermissionMode: () => true,
      respondToPermission: () => false,
      stop: vi.fn(),
      stopAll: vi.fn(),
      getSessionId: () => undefined
    })
    await service.start({ conversationId: 'conv', cwd: '/tmp', brand: 'openai' })
    const start = event('turn:start')
    publish([start, prompt])
    expect(service.getActiveTurn('conv')?.events).toEqual([start, prompt])
    pendingPermission.mockReturnValue(undefined)
    expect(service.getActiveTurn('conv')?.events).toEqual([start])
  })

  it('forgets a Claude conversation active turn on interrupt', async () => {
    const service = new AgentSessionService()
    await service.start({ conversationId: 'conv', cwd: '/tmp' })
    publish([event('turn:start'), event('agent:reasoning')])
    expect(service.getActiveTurn('conv')).not.toBeNull()

    service.interrupt('conv')

    expect(claude.interrupt).toHaveBeenCalled()
    expect(service.getActiveTurn('conv')).toBeNull()
  })

  it('hands a finished turn to the reply writer, and a background completion too', async () => {
    const service = new AgentSessionService()
    await service.start({ conversationId: 'conv', cwd: '/tmp' })
    const start = event('turn:start')
    const reply = event('agent:reasoning')
    const end = event('turn:end')

    publish([start, reply])
    expect(replies.onTurnComplete).not.toHaveBeenCalled()
    publish([end])

    expect(replies.onTurnComplete).toHaveBeenCalledWith([start, reply, end])

    const background = event('agent:background-complete')
    publish([background])
    expect(replies.onBackgroundCompletion).toHaveBeenCalledWith(background)
  })

  it('leaves another brand journal untouched on interrupt', async () => {
    const service = new AgentSessionService()
    await service.start({ conversationId: 'conv', cwd: '/tmp', brand: 'kiro' })
    publish([event('turn:start'), event('agent:reasoning')])

    service.interrupt('conv')

    expect(kiro.interrupt).toHaveBeenCalled()
    expect(service.getActiveTurn('conv')).not.toBeNull()
  })
})
