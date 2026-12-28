import { beforeEach, describe, expect, it } from 'vitest'
import type { PersistedChatMessage } from '@shared/chatDb'
import {
  flushFrame,
  openSpace,
  setupHarness,
  streamEvent,
  streamTerminal,
  type ApiMock
} from './_harness'
import { useChatStore } from '../chat'
import { toRuntimeMessage } from '../chat/shared'

describe('chat store — message agent identity persistence', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    openSpace()
    chat = useChatStore()
  })

  it('persists agentBrand and agentModel when saving an agent message', async () => {
    const tid = streamTerminal('conv-1')
    chat.startAgentMessage(
      tid,
      'Claude Sonnet 4.6',
      'simple-icons:claude',
      'claude-sonnet-4-6',
      'claude'
    )
    chat.ingestStreamEvent(streamEvent('agent:reasoning', tid, { content: 'Hello' }))
    await flushFrame()
    await chat.completeAgentMessage(tid)
    await flushFrame()

    expect(h.api.chatAddMessage).toHaveBeenCalledWith(
      'conv-1',
      expect.objectContaining({
        role: 'agent',
        agentLabel: 'Claude Sonnet 4.6',
        agentBrand: 'claude',
        agentModel: 'claude-sonnet-4-6'
      })
    )
  })

  it('hydrates brand and model from persisted rows and ignores legacy nulls or unknown brands', () => {
    const persisted: PersistedChatMessage = {
      id: 'm1',
      conversationId: 'conv-1',
      role: 'agent',
      content: 'Done',
      displayContent: null,
      timestamp: '2026-01-01T00:00:00.000Z',
      terminalId: null,
      agentLabel: 'GPT-5.4',
      agentIcon: 'simple-icons:openai',
      agentBrand: 'openai',
      agentModel: 'gpt-5.4',
      sortOrder: 1,
      parts: []
    }
    expect(toRuntimeMessage(persisted)).toMatchObject({
      brand: 'openai',
      model: 'gpt-5.4'
    })

    const legacy: PersistedChatMessage = {
      ...persisted,
      id: 'm2',
      agentBrand: null,
      agentModel: null
    }
    expect(toRuntimeMessage(legacy)).toMatchObject({
      brand: undefined,
      model: undefined
    })

    const unknownBrand: PersistedChatMessage = {
      ...persisted,
      id: 'm3',
      agentBrand: 'not-a-brand'
    }
    expect(toRuntimeMessage(unknownBrand).brand).toBeUndefined()
  })
})
