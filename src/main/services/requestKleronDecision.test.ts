import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PermissionRequest } from '../../shared/streamEvents'

vi.mock('./windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('./SettingsService', () => ({ settingsService: { get: () => 30 } }))
vi.mock('../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))

import {
  InteractionBusyError,
  kleronMcpInteractionBroker as broker
} from './KleronMcpInteractionBroker'
import { requestKleronDecision } from './requestKleronDecision'

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/** Every raised card, by tool name, plus a way to answer it. */
function chat(conversationId = 'c'): {
  shown: string[]
  ask(toolName: string, opts?: { queue?: boolean; signal?: AbortSignal }): Promise<string>
  answer(toolName: string): void
} {
  const cards = new Map<string, PermissionRequest>()
  return {
    get shown() {
      return [...cards.keys()]
    },
    ask: async (toolName, opts = { queue: true }) => {
      const decision = await requestKleronDecision({
        conversationId,
        request: { toolName, toolInput: {}, message: toolName },
        emit: (event) => {
          if (event.permission) cards.set(toolName, event.permission)
        },
        ...opts
      })
      return decision.behavior
    },
    answer: (toolName) => {
      broker.resolve({ requestId: cards.get(toolName)!.requestId, behavior: 'allow' })
    }
  }
}

afterEach(() => void broker.cancelAll())

describe('requestKleronDecision queueing', () => {
  it('shows a parallel batch one card at a time, in order, and denies none', async () => {
    const c = chat()
    const all = Promise.all([c.ask('a'), c.ask('b'), c.ask('c')])
    await flush()
    expect(c.shown).toEqual(['a'])
    c.answer('a')
    await flush()
    expect(c.shown).toEqual(['a', 'b'])
    c.answer('b')
    await flush()
    c.answer('c')
    await expect(all).resolves.toEqual(['allow', 'allow', 'allow'])
    expect(broker.hasPendingFor('c')).toBe(false)
  })

  it('still refuses a second caller that did not ask to queue', async () => {
    const c = chat()
    const first = c.ask('a')
    await expect(c.ask('b', {})).rejects.toBeInstanceOf(InteractionBusyError)
    c.answer('a')
    await first
  })

  it('does not wait on another conversation', async () => {
    const [one, two] = [chat('one'), chat('two')]
    const all = Promise.all([one.ask('a'), two.ask('b')])
    expect(two.shown).toEqual(['b'])
    one.answer('a')
    two.answer('b')
    await all
  })

  it('drops an aborted request from the queue and shows the next', async () => {
    const c = chat()
    const abort = new AbortController()
    const first = c.ask('a')
    const second = expect(c.ask('b', { queue: true, signal: abort.signal })).rejects.toThrow(
      'Cancelled'
    )
    const third = c.ask('c')
    abort.abort()
    await second
    c.answer('a')
    await first
    await flush()
    expect(c.shown).toEqual(['a', 'c'])
    c.answer('c')
    await third
  })

  // AcpPermissions.cancelAll aborts the shown request first, which frees the slot.
  it('raises no queued card when a whole batch is aborted at once', async () => {
    const c = chat()
    const aborts = [new AbortController(), new AbortController()]
    const batch = Promise.allSettled([
      c.ask('a', { queue: true, signal: aborts[0].signal }),
      c.ask('b', { queue: true, signal: aborts[1].signal })
    ])
    for (const a of aborts) a.abort()
    expect((await batch).map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(c.shown).toEqual(['a'])
    expect(broker.hasPendingFor('c')).toBe(false)
  })

  it('raises no queued card after the conversation is cancelled', async () => {
    const c = chat()
    const batch = Promise.allSettled([c.ask('a'), c.ask('b')])
    broker.cancelByConversation('c', 'Interrupted')
    expect((await batch).map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(c.shown).toEqual(['a'])
  })
})
