import { computed, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness } from '@renderer/stores/__tests__/_harness'
import { useChatStore } from '@renderer/stores/chat'
import type { AgentConfig, ChatMessage } from '@renderer/types'

vi.mock('@renderer/composables/useKickoff', () => ({
  useKickoff: () => ({
    kickoff: vi.fn(),
    resolvePlacement: vi.fn(async () => ({ cwd: '/proj', reason: 'fafo', at: 0 }))
  })
}))
vi.mock('@renderer/composables/useAgentConfig', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useAgentConfig')>()),
  usesStreamSession: () => true
}))

import { useChatRetry } from '../useChatRetry'

const CONV = 'conv-1'
const AGENT = { id: 'claude', label: 'Claude', brand: 'claude', shell: 'bash' } as AgentConfig

describe('useChatRetry', () => {
  const unhandled = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    process.on('unhandledRejection', unhandled)
  })
  afterEach(() => {
    process.off('unhandledRejection', unhandled)
    vi.useRealTimers()
  })

  it('leaves no wait behind when a replayed message cannot be sent', async () => {
    const h = setupHarness()
    const chat = useChatStore()
    const message = (role: ChatMessage['role'], content: string): ChatMessage => ({
      id: content,
      role,
      content,
      timestamp: '2026-12-01T00:00:00Z'
    })
    chat.addMessageTo(CONV, message('user', 'again'))
    chat.addMessageTo(CONV, message('agent', 'reply'))
    h.api.claudeStreamIsAlive = vi.fn(async () => false)
    h.api.chatGetMessages = vi.fn(async () => [message('user', 'earlier')])
    h.api.claudeStreamSendUser = vi.fn(async () => false)

    const draft = ref('')
    await useChatRetry({
      convId: computed(() => CONV),
      composerKey: computed(() => CONV),
      composerAgent: computed(() => AGENT),
      input: computed({ get: () => draft.value, set: (v) => (draft.value = v) }),
      submit: vi.fn()
    }).retryLastMessage()
    expect(h.api.claudeStreamSendUser).toHaveBeenCalled()
    expect(draft.value).toBe('again')

    await vi.advanceTimersByTimeAsync(120_000)
    vi.useRealTimers()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unhandled).not.toHaveBeenCalled()
  })
})
