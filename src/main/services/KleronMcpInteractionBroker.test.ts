import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KLERON_MCP_REQUEST_PREFIX, KleronMcpInteractionBroker } from './KleronMcpInteractionBroker'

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
    conversationId = 'conv-1'
  ): ReturnType<KleronMcpInteractionBroker['wait']> {
    return broker.wait({
      requestId,
      conversationId,
      sessionToken: 'tok-1',
      toolName: 'kleron_ask_user',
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
    expect(handled).toBe(true)
    await expect(pending).resolves.toMatchObject({ behavior: 'allow' })
    expect(broker.hasPendingFor('conv-1')).toBe(false)
  })

  it('returns false for unknown request ids', () => {
    expect(broker.resolve({ requestId: 'kleron-mcp:nope', behavior: 'deny' })).toBe(false)
  })

  it('rejects on timeout', async () => {
    const id = broker.nextRequestId()
    const pending = waitFor(id)
    const assertion = expect(pending).rejects.toThrow(/No user response within 30 minutes/)
    vi.advanceTimersByTime(30 * 60_000 + 1)
    await assertion
    // A late resolve after timeout is a no-op.
    expect(broker.resolve({ requestId: id, behavior: 'allow' })).toBe(false)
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
})
