import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KLERON_MCP_REQUEST_PREFIX } from '../../shared/permissions'
import { INTERACTION_BUSY_MESSAGE } from '../../shared/streamEvents'
import {
  InteractionBusyError,
  InteractionDetachedError,
  KleronMcpInteractionBroker
} from './KleronMcpInteractionBroker'

describe('KleronMcpInteractionBroker', () => {
  let broker: KleronMcpInteractionBroker

  beforeEach(() => {
    vi.useFakeTimers()
    broker = new KleronMcpInteractionBroker()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function waitFor(
    requestId: string,
    conversationId = 'conv-1',
    toolName = 'kleron_ask_user'
  ): ReturnType<KleronMcpInteractionBroker['wait']> {
    return broker.wait({
      requestId,
      conversationId,
      sessionToken: 'tok-1',
      toolName,
      timeoutMinutes: 30
    })
  }

  it('issues prefixed request ids that owns() recognizes', () => {
    const id = broker.nextRequestId()
    expect(id.startsWith(KLERON_MCP_REQUEST_PREFIX)).toBe(true)
    expect(KleronMcpInteractionBroker.owns(id)).toBe(true)
    expect(KleronMcpInteractionBroker.owns('123')).toBe(false)
  })

  it('resolves a pending interaction with the decision', async () => {
    const id = broker.nextRequestId()
    const pending = waitFor(id)
    expect(broker.hasPendingFor('conv-1')).toBe(true)

    const handled = broker.resolve({
      requestId: id,
      behavior: 'allow',
      updatedInput: { answers: { 'Which color?': 'Blue' } }
    })
    expect(handled).toBe('delivered')
    await expect(pending).resolves.toMatchObject({ behavior: 'allow' })
    expect(broker.hasPendingFor('conv-1')).toBe(false)
  })

  // agy's native ask_question ends the turn, so its card is detached from the start and the answer
  // goes back as the agent's next user turn.
  it('starts a deliverAsTurn interaction detached, holding the slot until answered', async () => {
    const pending = broker.wait({
      requestId: 'q1',
      conversationId: 'conv-1',
      toolName: 'AskUserQuestion',
      timeoutMinutes: 30,
      ackSeconds: 1,
      deliverAsTurn: true
    })
    expect(broker.isDetached('q1')).toBe(true)
    expect(broker.hasPendingFor('conv-1')).toBe(true)
    // The ack timer never arms: nothing about the interaction changes on its own.
    vi.advanceTimersByTime(5_000)
    expect(broker.isDetached('q1')).toBe(true)
    expect(broker.resolve({ requestId: 'q1', behavior: 'allow' })).toBe('detached')
    expect(broker.hasPendingFor('conv-1')).toBe(false)
    await expect(pending).resolves.toMatchObject({ behavior: 'allow' })
  })

  it('expires a deliverAsTurn interaction through onDetachedExpiry', async () => {
    const onDetachedExpiry = vi.fn()
    const pending = broker.wait({
      requestId: 'q2',
      conversationId: 'conv-1',
      toolName: 'AskUserQuestion',
      timeoutMinutes: 1,
      deliverAsTurn: true,
      onDetachedExpiry
    })
    const settled = pending.catch((e: Error) => e.message)
    vi.advanceTimersByTime(60_000)
    expect(onDetachedExpiry).toHaveBeenCalledOnce()
    expect(await settled).toMatch(/No user response/)
  })

  it('reports unknown request ids as undeliverable', () => {
    expect(broker.resolve({ requestId: 'kleron-mcp:nope', behavior: 'deny' })).toBe('unknown')
  })

  it('rejects on timeout', async () => {
    const id = broker.nextRequestId()
    const pending = waitFor(id)
    const assertion = expect(pending).rejects.toThrow(/No user response within 30 minutes/)
    vi.advanceTimersByTime(30 * 60_000 + 1)
    await assertion
    // A late resolve after timeout is a no-op.
    expect(broker.resolve({ requestId: id, behavior: 'allow' })).toBe('unknown')
  })

  it('cancels by conversation without touching other conversations', async () => {
    const a = broker.nextRequestId()
    const b = broker.nextRequestId()
    const pendingA = waitFor(a, 'conv-a')
    const pendingB = waitFor(b, 'conv-b')

    const assertion = expect(pendingA).rejects.toThrow('Cancelled by user')
    const cancelled = broker.cancelByConversation('conv-a')
    expect(cancelled).toEqual([a])
    await assertion

    expect(broker.hasPendingFor('conv-a')).toBe(false)
    expect(broker.hasPendingFor('conv-b')).toBe(true)

    broker.resolve({ requestId: b, behavior: 'deny' })
    await expect(pendingB).resolves.toMatchObject({ behavior: 'deny' })
  })

  it('cancels by session token', async () => {
    const id = broker.nextRequestId()
    const pending = waitFor(id)
    const assertion = expect(pending).rejects.toThrow('Cancelled by user')
    expect(broker.cancelBySessionToken('tok-1')).toEqual([id])
    await assertion
  })

  it('cancelAll rejects everything with the shutdown reason', async () => {
    const id = broker.nextRequestId()
    const pending = waitFor(id)
    const assertion = expect(pending).rejects.toThrow('Shutting down')
    broker.cancelAll()
    await assertion
  })

  describe('cancel(requestId)', () => {
    it('cancels only that interaction and frees its slot', async () => {
      const mine = broker.nextRequestId()
      const other = broker.nextRequestId()
      const pending = waitFor(mine)
      const unrelated = waitFor(other, 'conv-2')
      expect(broker.cancel(mine)).toBe(true)
      await expect(pending).rejects.toThrow('Cancelled')
      expect(broker.hasPendingFor('conv-1')).toBe(false)
      expect(broker.hasPendingFor('conv-2')).toBe(true)
      expect(broker.cancel(mine)).toBe(false)
      expect(broker.resolve({ requestId: mine, behavior: 'allow' })).toBe('unknown')
      broker.resolve({ requestId: other, behavior: 'allow' })
      await unrelated
    })
  })

  describe('per-conversation admission', () => {
    it('refuses a parallel batch for the same conversation (one tick, N wait())', async () => {
      // Grok and Cursor emit several kleron_ask_user calls in one assistant turn. Each wait() runs
      // synchronously to registration or refusal, so this simulates a batched tool-call frame
      // without Electron: N admits attempted before any resolve.
      const ids = [broker.nextRequestId(), broker.nextRequestId(), broker.nextRequestId()]
      const first = waitFor(ids[0])
      expect(() => waitFor(ids[1])).toThrow(InteractionBusyError)
      expect(() => waitFor(ids[2])).toThrow(InteractionBusyError)
      expect(broker.hasPendingFor('conv-1')).toBe(true)

      broker.resolve({ requestId: ids[0], behavior: 'allow' })
      await expect(first).resolves.toMatchObject({ behavior: 'allow' })
      expect(broker.hasPendingFor('conv-1')).toBe(false)
      // Refused ids never entered pending — a late resolve is a no-op.
      expect(broker.resolve({ requestId: ids[1], behavior: 'allow' })).toBe('unknown')
    })

    it('throws synchronously with an actionable message (not a dangling rejected promise)', async () => {
      const firstId = broker.nextRequestId()
      const first = waitFor(firstId)
      try {
        waitFor(broker.nextRequestId())
        expect.unreachable('second wait() must throw')
      } catch (err) {
        expect(err).toBeInstanceOf(InteractionBusyError)
        expect((err as Error).message).toBe(INTERACTION_BUSY_MESSAGE)
      }
      broker.resolve({ requestId: firstId, behavior: 'allow' })
      await first
    })

    it('refuses a second blocking tool while the first is still pending', async () => {
      const firstId = broker.nextRequestId()
      const first = waitFor(firstId, 'conv-1', 'kleron_ask_user')
      expect(() => waitFor(broker.nextRequestId(), 'conv-1', 'kleron_propose_plan')).toThrow(
        InteractionBusyError
      )
      expect(() => waitFor(broker.nextRequestId(), 'conv-1', 'kleron_kanban_create_card')).toThrow(
        InteractionBusyError
      )
      broker.resolve({ requestId: firstId, behavior: 'deny' })
      await first
    })

    it('admits a new interaction after the current one resolves', async () => {
      const firstId = broker.nextRequestId()
      const first = waitFor(firstId)
      broker.resolve({ requestId: firstId, behavior: 'allow' })
      await first

      const secondId = broker.nextRequestId()
      const second = waitFor(secondId)
      expect(broker.hasPendingFor('conv-1')).toBe(true)
      broker.resolve({ requestId: secondId, behavior: 'deny' })
      await expect(second).resolves.toMatchObject({ behavior: 'deny' })
    })

    it('admits a new interaction after timeout', async () => {
      const firstId = broker.nextRequestId()
      const first = waitFor(firstId)
      const timedOut = expect(first).rejects.toThrow(/No user response/)
      vi.advanceTimersByTime(30 * 60_000 + 1)
      await timedOut
      expect(broker.hasPendingFor('conv-1')).toBe(false)

      const secondId = broker.nextRequestId()
      const second = waitFor(secondId)
      broker.resolve({ requestId: secondId, behavior: 'allow' })
      await expect(second).resolves.toMatchObject({ behavior: 'allow' })
    })

    it('admits a new interaction after cancel; cancel does not leave orphans', async () => {
      const firstId = broker.nextRequestId()
      const first = waitFor(firstId)
      const cancelled = expect(first).rejects.toThrow('Cancelled by user')
      expect(broker.cancelByConversation('conv-1')).toEqual([firstId])
      await cancelled
      expect(broker.hasPendingFor('conv-1')).toBe(false)

      const secondId = broker.nextRequestId()
      const second = waitFor(secondId)
      broker.resolve({ requestId: secondId, behavior: 'allow' })
      await expect(second).resolves.toMatchObject({ behavior: 'allow' })
    })

    it('still admits concurrent interactions on different conversations', async () => {
      const a = broker.nextRequestId()
      const b = broker.nextRequestId()
      const pendingA = waitFor(a, 'conv-a')
      const pendingB = waitFor(b, 'conv-b')
      expect(broker.hasPendingFor('conv-a')).toBe(true)
      expect(broker.hasPendingFor('conv-b')).toBe(true)

      broker.resolve({ requestId: a, behavior: 'allow' })
      broker.resolve({ requestId: b, behavior: 'deny' })
      await expect(pendingA).resolves.toMatchObject({ behavior: 'allow' })
      await expect(pendingB).resolves.toMatchObject({ behavior: 'deny' })
    })
  })

  // An MCP client abandons a tool call after 60s (the SDK default, which no agent CLI overrides),
  // while a human can take minutes over a planning card. The broker releases the call at
  // `ackSeconds` and keeps the interaction alive.
  describe('detach (tool call outlives its MCP client request)', () => {
    function waitForAck(
      requestId: string,
      conversationId = 'conv-1',
      onDetachedExpiry?: () => void
    ): ReturnType<KleronMcpInteractionBroker['wait']> {
      return broker.wait({
        requestId,
        conversationId,
        sessionToken: 'tok-1',
        toolName: 'kleron_ask_user',
        timeoutMinutes: 30,
        ackSeconds: 45,
        onDetachedExpiry
      })
    }

    it('releases the tool call but keeps the card and the admission slot', async () => {
      const id = broker.nextRequestId()
      const pending = waitForAck(id)
      const assertion = expect(pending).rejects.toThrow(InteractionDetachedError)
      vi.advanceTimersByTime(45_000 + 1)
      await assertion

      expect(broker.hasPendingFor('conv-1')).toBe(true)
      expect(broker.isDetached(id)).toBe(true)
    })

    it('refuses a re-ask while detached, so a nudged model cannot restack cards', async () => {
      const id = broker.nextRequestId()
      const pending = waitForAck(id)
      const assertion = expect(pending).rejects.toThrow(InteractionDetachedError)
      vi.advanceTimersByTime(45_000 + 1)
      await assertion

      expect(() => waitForAck(broker.nextRequestId())).toThrow(InteractionBusyError)
    })

    it('reports a late answer as detached so the caller replays it as a user turn', async () => {
      const id = broker.nextRequestId()
      const pending = waitForAck(id)
      const assertion = expect(pending).rejects.toThrow(InteractionDetachedError)
      vi.advanceTimersByTime(45_000 + 1)
      await assertion

      expect(broker.resolve({ requestId: id, behavior: 'allow' })).toBe('detached')
      expect(broker.hasPendingFor('conv-1')).toBe(false)
    })

    it('answers inside the ack window still deliver in-band', async () => {
      const id = broker.nextRequestId()
      const pending = waitForAck(id)
      vi.advanceTimersByTime(30_000)

      expect(broker.resolve({ requestId: id, behavior: 'allow' })).toBe('delivered')
      await expect(pending).resolves.toMatchObject({ behavior: 'allow' })
      expect(broker.hasPendingFor('conv-1')).toBe(false)
    })

    it('omitting ackSeconds keeps the full blocking wait (in-process callers)', async () => {
      const id = broker.nextRequestId()
      const pending = waitFor(id)
      vi.advanceTimersByTime(45_000 + 1)

      expect(broker.isDetached(id)).toBe(false)
      expect(broker.resolve({ requestId: id, behavior: 'allow' })).toBe('delivered')
      await expect(pending).resolves.toMatchObject({ behavior: 'allow' })
    })

    it('calls back on hard-timeout expiry, since nobody is awaiting by then', async () => {
      const id = broker.nextRequestId()
      const onDetachedExpiry = vi.fn()
      const pending = waitForAck(id, 'conv-1', onDetachedExpiry)
      const assertion = expect(pending).rejects.toThrow(InteractionDetachedError)
      vi.advanceTimersByTime(45_000 + 1)
      await assertion
      expect(onDetachedExpiry).not.toHaveBeenCalled()

      vi.advanceTimersByTime(30 * 60_000 + 1)
      expect(onDetachedExpiry).toHaveBeenCalledTimes(1)
      expect(broker.hasPendingFor('conv-1')).toBe(false)
      expect(broker.resolve({ requestId: id, behavior: 'allow' })).toBe('unknown')
    })

    it('cancel drains a detached interaction and frees the slot', async () => {
      const id = broker.nextRequestId()
      const pending = waitForAck(id)
      const assertion = expect(pending).rejects.toThrow(InteractionDetachedError)
      vi.advanceTimersByTime(45_000 + 1)
      await assertion

      expect(broker.cancelByConversation('conv-1')).toEqual([id])
      expect(broker.hasPendingFor('conv-1')).toBe(false)
      expect(broker.isDetached(id)).toBe(false)
    })
  })
})
