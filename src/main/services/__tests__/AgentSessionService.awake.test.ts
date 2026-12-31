import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'
import { createKeepAwakeGate } from '../../platform/keepAwake'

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
  stop: vi.fn(),
  isAlive: () => true
}))
vi.mock('../ClaudeStreamSession', () => ({ claudeStreamSessionService: claude }))
vi.mock('../../adapters/kiro/session', () => ({ kiroAcpSession: {} }))
vi.mock('../../adapters/codex/appServerSession', () => ({
  CodexAppServerSession: function CodexAppServerSession() {
    return {}
  }
}))
vi.mock('../../adapters/codex/session', () => ({ codexExecSession: {} }))
vi.mock('../../adapters/cursor/session', () => ({ cursorExecSession: {} }))
vi.mock('../../adapters/http-agentic/session', () => ({ httpAgenticSession: {} }))
vi.mock('../../adapters/antigravity/agySession', () => ({ agyAcpChat: {} }))

const { AgentSessionService } = await import('../AgentSessionService')

const event = (type: string, agentId = 'stream:conv'): StreamEvent =>
  ({ type, agentId, timestamp: 0, message: '' }) as StreamEvent
const publish = (events: StreamEvent[]): void => {
  for (const fn of listeners) fn('parser:event', [events])
}

function awakeRecorder(): {
  held: string[]
  released: number
  holder: { hold: (reason: string) => () => void }
} {
  const held: string[] = []
  let released = 0
  return {
    held,
    get released() {
      return released
    },
    holder: {
      hold: (reason: string) => {
        held.push(reason)
        return () => {
          released += 1
        }
      }
    }
  }
}

describe('AgentSessionService keep-awake holds', () => {
  it('holds from turn:start to turn:end, once per turn', async () => {
    const awake = awakeRecorder()
    const service = new AgentSessionService(undefined, awake.holder)
    await service.start({ conversationId: 'conv', cwd: '/tmp' })

    publish([event('turn:start'), event('turn:start'), event('agent:reasoning')])
    expect(awake.held).toHaveLength(1)

    publish([event('turn:end')])
    expect(awake.released).toBe(1)
  })

  it('releases while waiting for the user, and holds again when work resumes', async () => {
    const awake = awakeRecorder()
    const service = new AgentSessionService(undefined, awake.holder)
    await service.start({ conversationId: 'conv', cwd: '/tmp' })

    publish([event('turn:start'), event('agent:permission-request')])
    expect(awake.held).toHaveLength(1)
    expect(awake.released).toBe(1)

    // A delegate reporting progress is not the user's answer.
    publish([event('agent:task-updated')])
    expect(awake.held).toHaveLength(1)

    publish([event('agent:tool-result')])
    expect(awake.held).toHaveLength(2)

    publish([event('agent:error')])
    expect(awake.released).toBe(2)
  })

  it('releases on turn:waiting and re-holds on the resumed turn', async () => {
    const awake = awakeRecorder()
    const service = new AgentSessionService(undefined, awake.holder)
    await service.start({ conversationId: 'conv', cwd: '/tmp' })

    publish([event('turn:start'), event('turn:waiting')])
    expect(awake.released).toBe(1)

    publish([event('turn:start')])
    expect(awake.held).toHaveLength(2)

    publish([event('agent:complete')])
    expect(awake.released).toBe(2)
  })

  it.each(['agent:error', 'agent:complete'] as const)(
    'releases when the process dies mid-turn (%s)',
    async (type) => {
      const awake = awakeRecorder()
      const service = new AgentSessionService(undefined, awake.holder)
      await service.start({ conversationId: 'conv', cwd: '/tmp' })
      publish([event('turn:start'), event(type)])
      expect([awake.held.length, awake.released]).toEqual([1, 1])
    }
  )

  it('releases when a silent session is ended', async () => {
    const awake = awakeRecorder()
    const service = new AgentSessionService(undefined, awake.holder)
    await service.start({ conversationId: 'conv', cwd: '/tmp' })
    publish([event('turn:start')])
    service.stop('conv', 'idle')
    expect(awake.released).toBe(1)
  })

  it('releases on Stop (interrupt) and on session stop, without a terminal event', async () => {
    const awake = awakeRecorder()
    const service = new AgentSessionService(undefined, awake.holder)
    await service.start({ conversationId: 'conv', cwd: '/tmp' })

    publish([event('turn:start')])
    service.interrupt('conv')
    expect(awake.released).toBe(1)

    publish([event('turn:start')])
    expect(awake.held).toHaveLength(2)
    service.stop('conv', 'deleted')
    expect(awake.released).toBe(2)
  })

  it('holds a running turn as soon as the computer is plugged in, not from the next one', async () => {
    const awake = awakeRecorder()
    let battery = true
    const gate = createKeepAwakeGate({
      enabled: () => true,
      onBattery: () => battery,
      hold: awake.holder.hold
    })
    const service = new AgentSessionService(undefined, gate)
    await service.start({ conversationId: 'conv', cwd: '/tmp' })
    publish([event('turn:start')])
    expect(awake.held).toHaveLength(0)

    battery = false
    gate.refresh()
    expect(awake.held).toHaveLength(1)
    publish([event('turn:end')])
    expect(awake.released).toBe(1)
  })

  it('keeps two chats independent', async () => {
    const awake = awakeRecorder()
    const service = new AgentSessionService(undefined, awake.holder)
    await service.start({ conversationId: 'conv', cwd: '/tmp' })
    await service.start({ conversationId: 'conv2', cwd: '/tmp' })

    publish([event('turn:start', 'stream:conv'), event('turn:start', 'stream:conv2')])
    expect(awake.held).toHaveLength(2)

    publish([event('turn:end', 'stream:conv')])
    expect(awake.released).toBe(1)

    service.stopAll()
    expect(awake.released).toBe(2)
  })
})
