import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { setupHarness, streamTerminal, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import type { AgentConfig } from '@renderer/types'

// The drain must not depend on a mounted Chat panel: a queued message in a
// chat the user has switched away from sends as soon as that chat's turn ends.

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

import { useChatSend, useQueueDrain } from '../useChatSend'

const AGENT = {
  id: 'claude-opus',
  label: 'Claude',
  brand: 'claude',
  cliCommand: 'claude',
  shell: 'bash'
} as AgentConfig

function queued(id: string, text: string): QueuedChatMessage {
  return { id, text, agentPrompt: text, displayContent: text, queuedAt: '2026-10-27T00:00:00Z' }
}

/** Let the drain watcher fire and its async send settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('useQueueDrain', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    h = setupHarness()
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    h.api.usageActivity = vi.fn()
    chat = useChatStore()
    vi.spyOn(chat, 'agentConfigFor').mockReturnValue(AGENT)
    chat.currentConversationId = 'conv-focused'
    chat.ensureConvState('conv-hidden')
  })

  it("sends a hidden chat's queued message when its turn ends", async () => {
    chat.startAgentMessage(streamTerminal('conv-hidden'), 'Claude')
    chat.enqueueMessage('conv-hidden', queued('a', 'second prompt'))

    useQueueDrain()
    await settle()
    // Mid-turn: nothing sends yet.
    expect(h.api.claudeStreamSendUser).not.toHaveBeenCalled()

    chat.stopCurrentTurn('conv-hidden', { pauseQueue: false })
    await settle()

    expect(h.api.claudeStreamSendUser).toHaveBeenCalledTimes(1)
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(
      'conv-hidden',
      'second prompt',
      undefined,
      'a'
    )
    expect(chat.getQueueFor('conv-hidden')).toEqual([])
    expect(chat.getMessagesFor('conv-hidden').some((m) => m.id === 'a')).toBe(true)
  })

  it('sends a typed message past background work, while the queue waits for it', async () => {
    const TERM = streamTerminal('conv-hidden')
    chat.startAgentMessage(TERM, 'Claude')
    chat.enqueueMessage('conv-hidden', queued('a', 'queued earlier'))
    chat.completeAgentMessage(TERM, false)
    // A dev server never ends, so nothing typed may wait for it.
    chat.ensureConvState('conv-hidden').backgroundWaitTasks = [
      { id: 't1', taskType: 'local_bash', label: 'npm run dev', startedAt: 0, status: 'running' }
    ]

    useQueueDrain()
    await settle()
    expect(h.api.claudeStreamSendUser).not.toHaveBeenCalled()

    await useChatSend().sendOrQueue('conv-hidden', queued('b', 'typed now'))
    await settle()

    expect(h.api.claudeStreamSendUser).toHaveBeenCalledTimes(1)
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(
      'conv-hidden',
      'typed now',
      undefined,
      'b'
    )
    expect(chat.getQueueFor('conv-hidden').map((m) => m.id)).toEqual(['a'])
  })

  it('leaves a queue paused by a Stop alone', async () => {
    chat.startAgentMessage(streamTerminal('conv-hidden'), 'Claude')
    chat.enqueueMessage('conv-hidden', queued('a', 'second prompt'))

    useQueueDrain()
    chat.stopCurrentTurn('conv-hidden')
    await settle()

    expect(h.api.claudeStreamSendUser).not.toHaveBeenCalled()
    expect(chat.getQueueFor('conv-hidden')).toHaveLength(1)
  })
})
