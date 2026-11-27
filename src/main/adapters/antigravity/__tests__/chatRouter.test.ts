// The Antigravity transport switch (WS40-5): new chats follow the setting, a
// running chat stays on its transport, and the opt-in covers agy ACP.
import { describe, expect, it, vi } from 'vitest'
import {
  AGY_DISABLED_MESSAGE,
  AntigravityChatRouter,
  type AntigravityChatImpl,
  type AntigravityTransport
} from '../chatRouter'

function fakeImpl(): AntigravityChatImpl<{ conversationId: string }> & {
  live: Set<string>
} {
  const live = new Set<string>()
  return {
    live,
    start: vi.fn(async ({ conversationId }) => {
      live.add(conversationId)
      return `stream:${conversationId}`
    }),
    sendUser: vi.fn(() => true),
    interrupt: vi.fn(),
    setPermissionMode: vi.fn(() => true),
    respondToPermission: vi.fn(() => false),
    stop: vi.fn((id: string) => void live.delete(id)),
    isAlive: vi.fn((id: string) => live.has(id)),
    getSessionId: vi.fn(() => undefined),
    stopAll: vi.fn(() => live.clear())
  }
}

type FakeImpl = ReturnType<typeof fakeImpl>

function setup(
  transport: AntigravityTransport = 'acp',
  enabled = true
): {
  acp: FakeImpl
  cascade: FakeImpl
  state: { transport: AntigravityTransport; enabled: boolean }
  router: AntigravityChatRouter<{ conversationId: string }>
} {
  const acp = fakeImpl()
  const cascade = fakeImpl()
  const state = { transport, enabled }
  const router = new AntigravityChatRouter(
    { acp, cascade },
    { transport: () => state.transport, enabled: () => state.enabled }
  )
  return { acp, cascade, state, router }
}

describe('AntigravityChatRouter', () => {
  it('starts new chats on the selected transport', async () => {
    const { acp, cascade, router } = setup('acp')
    await router.start({ conversationId: 'a' })
    expect(acp.start).toHaveBeenCalledOnce()
    expect(cascade.start).not.toHaveBeenCalled()
    expect(router.sendUser('a', 'hi')).toBe(true)
    expect(acp.sendUser).toHaveBeenCalledWith('a', 'hi', undefined)
  })

  it('keeps a running chat on its transport when the setting flips', async () => {
    const { acp, cascade, state, router } = setup('acp')
    await router.start({ conversationId: 'a' })
    state.transport = 'cascade'
    router.sendUser('a', 'still acp')
    router.interrupt('a', { endCommands: true })
    expect(acp.sendUser).toHaveBeenCalledOnce()
    expect(acp.interrupt).toHaveBeenCalledWith('a', { endCommands: true })
    expect(cascade.sendUser).not.toHaveBeenCalled()
  })

  it('moves a restarted chat to the new transport, ending the old session', async () => {
    const { acp, cascade, state, router } = setup('cascade')
    await router.start({ conversationId: 'a' })
    state.transport = 'acp'
    await router.start({ conversationId: 'a' })
    expect(cascade.stop).toHaveBeenCalledWith('a')
    expect(acp.start).toHaveBeenCalledOnce()
    expect(router.transportOf('a')).toBe('acp')
  })

  it('refuses an agy ACP start while the opt-in is off', async () => {
    const { acp, router } = setup('acp', false)
    await expect(router.start({ conversationId: 'a' })).rejects.toThrow(AGY_DISABLED_MESSAGE)
    expect(acp.start).not.toHaveBeenCalled()
  })

  it('stops every session on both transports', async () => {
    const { acp, cascade, router } = setup()
    router.stopAll()
    expect(acp.stopAll).toHaveBeenCalledOnce()
    expect(cascade.stopAll).toHaveBeenCalledOnce()
  })
})
