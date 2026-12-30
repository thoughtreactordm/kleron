import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createChatEventNotifier, type ChatEventNotifierDeps } from '../chatEventNotifier'
import {
  STREAM_TERMINAL_PREFIX,
  type StreamEvent,
  type StreamEventType
} from '@shared/streamEvents'
import type { NotifyRequest } from '@shared/notifications'

const record = vi.fn()
// The factory is hoisted above `record`, so it has to read it at call time.
vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: (r: unknown) => {
    record(r)
    return true
  }
}))

/**
 * Main firing a chat's own notifications when no renderer will (R1-3).
 *
 * The desktop's renderer builds these and hands them to `notify()`; a device may
 * not, so with the window closed the push the person switched on never fired.
 * What these pin is who fires and when — the content is `chatNotifyRequest`'s,
 * tested in `src/shared/__tests__/chatNotification.test.ts`.
 */
const CONV = 'conv-1'
const TERM = `${STREAM_TERMINAL_PREFIX}${CONV}`
const PROJECT = '/home/dev/kleron'

function event(type: StreamEventType, over: Partial<StreamEvent> = {}): StreamEvent {
  return {
    type,
    agentId: TERM,
    timestamp: 1000,
    message: '',
    ...over
  }
}

let sent: NotifyRequest[]

function notifier(
  over: Partial<ChatEventNotifierDeps> = {}
): ReturnType<typeof createChatEventNotifier> {
  return createChatEventNotifier({
    router: { projectFor: () => PROJECT },
    hasRenderer: () => false,
    agentOf: () => ({ brand: 'claude', model: 'opus-5.5' }),
    readConversation: ((): unknown => ({
      title: 'Wire the gateway'
    })) as ChatEventNotifierDeps['readConversation'],
    notify: (req) => {
      sent.push(req)
    },
    ...over
  })
}

describe('chatEventNotifier', () => {
  beforeEach(() => {
    sent = []
    record.mockClear()
  })

  it('raises "needs you" for a permission request, naming the tool', () => {
    notifier().onEvents([event('agent:permission-request', { toolName: 'Bash' })])

    expect(sent).toHaveLength(1)
    expect(sent[0]!.type).toBe('attention')
    expect(sent[0]!.target).toEqual({ kind: 'conversation', conversationId: CONV })
    // The push half carries the brand and the folder, never the chat's title.
    expect(sent[0]!.push?.message).toBe('Claude · kleron')
    expect(JSON.stringify(sent[0]!.push)).not.toContain('Wire the gateway')
  })

  it('raises "turn finished" when a turn ends', () => {
    notifier().onTurnComplete([event('turn:start'), event('turn:end')])

    expect(sent).toHaveLength(1)
    expect(sent[0]!.type).toBe('turnComplete')
  })

  it('stays quiet while a renderer is up, which fires its own', () => {
    const live = notifier({ hasRenderer: () => true })
    live.onEvents([event('agent:permission-request', { toolName: 'Bash' })])
    live.onTurnComplete([event('turn:start'), event('turn:end')])

    expect(sent).toEqual([])
  })

  it('does not call a turn paused by a prompt finished', () => {
    // `turn:waiting` is the permission prompt's own pause, which already raised
    // "needs you"; a "finished" beside it would be two pushes for one stop.
    notifier().onTurnComplete([event('turn:start'), event('turn:waiting')])

    expect(sent).toEqual([])
  })

  it('stays quiet for a turn the agent ran by itself and had no answer in', () => {
    notifier().onTurnComplete([event('turn:start'), event('turn:end', { answeredNothing: true })])

    expect(sent).toEqual([])
  })

  it('calls a turn that died an error, not a finish', () => {
    // `agent:error` closes a turn as surely as `turn:end` does, and the
    // renderer raises "Agent error" for it rather than "Turn finished".
    notifier().onTurnComplete([
      event('turn:start'),
      event('agent:error', { message: 'the CLI exited 1' })
    ])

    expect(sent[0]!.type).toBe('turnError')
    expect(sent[0]!.body).toContain('the CLI exited 1')
  })

  it('ignores a stream that is not a chat, and a space that has gone', () => {
    const quiet = notifier()
    quiet.onEvents([event('agent:permission-request', { agentId: 'terminal-7', toolName: 'Bash' })])
    quiet.onTurnComplete([event('turn:start', { agentId: `${STREAM_TERMINAL_PREFIX}__draft__` })])
    notifier({ router: { projectFor: () => null } }).onTurnComplete([
      event('turn:start'),
      event('turn:end')
    ])

    expect(sent).toEqual([])
  })

  it('reports a failure instead of taking the broadcast down with it', () => {
    notifier({
      readConversation: ((): never => {
        throw new Error('the database is gone')
      }) as unknown as ChatEventNotifierDeps['readConversation']
    }).onTurnComplete([event('turn:start'), event('turn:end')])

    expect(sent).toEqual([])
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'warn', tag: 'chat:notify-failed' })
    )
  })

  it('falls back to the brand when the session named no agent', () => {
    notifier({ agentOf: () => undefined }).onTurnComplete([event('turn:start'), event('turn:end')])

    expect(sent[0]!.title).toBe('Agent finished')
  })
})
