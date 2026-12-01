// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as os from 'os'
import type { KleronToolContext } from '../../kleron-tools/core'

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

import { kleronMcpInteractionBroker } from '../KleronMcpInteractionBroker'
import { kleronMcpService as svc } from '../KleronMcpService'

type Internals = {
  bindings: Map<string, unknown>
  toolContext(binding: unknown): KleronToolContext
}

const REQUEST = {
  toolName: 'kleron_kanban_create_card',
  toolInput: { title: 'Feed drops approvals' },
  message: 'Agent wants to create a card: "Feed drops approvals"'
}

async function contextFor(
  conversationId: string
): Promise<{ ctx: KleronToolContext; emit: ReturnType<typeof vi.fn> }> {
  const ep = await svc.issueSession({
    conversationId,
    brand: 'claude',
    transport: 'stream-session',
    terminalId: `stream:${conversationId}`
  })
  const internals = svc as unknown as Internals
  const ctx = internals.toolContext(internals.bindings.get(ep.sessionToken))
  const emit = vi.fn()
  return { ctx: { ...ctx, emit }, emit }
}

describe('KleronMcpService — a Kleron tool asking for permission', (): void => {
  afterEach(async (): Promise<void> => {
    await svc.stopAll()
  })

  it("asks in a chat's session", async (): Promise<void> => {
    const { ctx } = await contextFor('conv-chat')
    const pending = ctx.requestDecision(REQUEST)
    expect(kleronMcpInteractionBroker.hasPendingFor('conv-chat')).toBe(true)
    kleronMcpInteractionBroker.cancelByConversation('conv-chat', 'test over')
    await expect(pending).rejects.toThrow()
  })
})
