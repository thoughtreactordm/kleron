// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as os from 'os'

vi.mock('electron', (): { app: { getPath: () => string; getVersion: () => string } } => ({
  app: {
    getPath: (): string => os.tmpdir(),
    getVersion: (): string => '0.0.0-test'
  }
}))
vi.mock(
  '../windowBroadcast',
  (): { broadcast: ReturnType<typeof vi.fn>; onBroadcast: () => () => void } => ({
    broadcast: vi.fn(),
    onBroadcast: (): (() => void) => (): void => {}
  })
)

import { kleronMcpService as svc } from '../KleronMcpService'

describe('KleronMcpService — waitForFirstRequest / noteRequest', (): void => {
  afterEach(async (): Promise<void> => {
    vi.useRealTimers()
    await svc.stopAll()
  })

  it('waiter resolves true when noteRequest(token) is called after waiting starts', async (): Promise<void> => {
    const ep = await svc.issueSession({
      conversationId: 'conv-a',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-a'
    })
    const waitPromise = svc.waitForFirstRequest(ep.sessionToken, 5000)
    ;(svc as unknown as { noteRequest(t: string): void }).noteRequest(ep.sessionToken)
    const result = await waitPromise
    expect(result).toBe(true)
  })

  it('resolves true immediately when noteRequest already ran for that token', async (): Promise<void> => {
    const ep = await svc.issueSession({
      conversationId: 'conv-b',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-b'
    })
    ;(svc as unknown as { noteRequest(t: string): void }).noteRequest(ep.sessionToken)
    const result = await svc.waitForFirstRequest(ep.sessionToken, 5000)
    expect(result).toBe(true)
  })

  it('resolves false after the timeout (advance fake timers past timeoutMs) when no request came', async (): Promise<void> => {
    const ep = await svc.issueSession({
      conversationId: 'conv-c',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-c'
    })
    vi.useFakeTimers()
    try {
      const waitPromise = svc.waitForFirstRequest(ep.sessionToken, 1000)
      await vi.advanceTimersByTimeAsync(1001)
      const result = await waitPromise
      expect(result).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('two concurrent waiters on the same token both resolve true on one noteRequest', async (): Promise<void> => {
    const ep = await svc.issueSession({
      conversationId: 'conv-d',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-d'
    })
    const waitPromise1 = svc.waitForFirstRequest(ep.sessionToken, 5000)
    const waitPromise2 = svc.waitForFirstRequest(ep.sessionToken, 5000)
    ;(svc as unknown as { noteRequest(t: string): void }).noteRequest(ep.sessionToken)
    const [res1, res2] = await Promise.all([waitPromise1, waitPromise2])
    expect(res1).toBe(true)
    expect(res2).toBe(true)
  })

  it('noteRequest for a DIFFERENT token does not resolve the waiter (it times out false)', async (): Promise<void> => {
    const epA = await svc.issueSession({
      conversationId: 'conv-e-a',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-e-a'
    })
    const epB = await svc.issueSession({
      conversationId: 'conv-e-b',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-e-b'
    })
    vi.useFakeTimers()
    try {
      const waitPromiseA = svc.waitForFirstRequest(epA.sessionToken, 1000)
      ;(svc as unknown as { noteRequest(t: string): void }).noteRequest(epB.sessionToken)
      await vi.advanceTimersByTimeAsync(1001)
      const resultA = await waitPromiseA
      expect(resultA).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('revoke(token) resolves a pending waiter false', async (): Promise<void> => {
    const ep = await svc.issueSession({
      conversationId: 'conv-f',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-f'
    })
    const waitPromise = svc.waitForFirstRequest(ep.sessionToken, 5000)
    svc.revoke(ep.sessionToken)
    const result = await waitPromise
    expect(result).toBe(false)
  })
})
