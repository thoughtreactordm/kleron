import { beforeEach, describe, expect, it } from 'vitest'
import type { ConversationSummary } from '@shared/chatDb'
import { setupHarness, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'

// ---------------------------------------------------------------------------
// Agent-reported conversation facts (WS28-5): an agent-generated title and the
// model/mode the agent says it switched to. Brand-neutral by contract.
// ---------------------------------------------------------------------------

function conversation(id: string, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id,
    title: 'First prompt',
    pinned: false,
    createdAt: 0,
    updatedAt: 0,
    titleManuallySet: false,
    ...extra
  } as ConversationSummary
}

describe('chat store — agent reports', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
  })

  it('applies an agent title and saves it', async () => {
    chat.conversations.push(conversation('c1'))
    await chat.applyAgentTitle(streamTerminal('c1'), '  Edit notes and verify  ')
    expect(chat.conversations.find((c) => c.id === 'c1')?.title).toBe('Edit notes and verify')
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith('c1', {
      title: 'Edit notes and verify',
      onlyIfNotManual: true
    })
  })

  it('never overrides a title the user set', async () => {
    chat.conversations.push(conversation('c2', { title: 'Mine', titleManuallySet: true }))
    await chat.applyAgentTitle(streamTerminal('c2'), 'Agent title')
    expect(chat.conversations.find((c) => c.id === 'c2')?.title).toBe('Mine')
    expect(h.api.chatUpdateConversation).not.toHaveBeenCalled()
  })

  it('merges agent config reports per conversation', () => {
    chat.ingestAgentConfig(streamTerminal('c3'), { model: 'claude-sonnet-4.5', mode: 'vibe' })
    chat.ingestAgentConfig(streamTerminal('c3'), { mode: 'plan' })
    expect(chat.agentReportedConfigFor('c3')).toEqual({ model: 'claude-sonnet-4.5', mode: 'plan' })
    expect(chat.agentReportedConfigFor('other')).toBeNull()
  })
})
