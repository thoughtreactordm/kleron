import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { setupHarness, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { useCapabilitiesStore } from '../capabilities'
import { useAgentConfig } from '../../composables/useAgentConfig'
import type { AgentConfig } from '../../types'
import type { CapabilityMap } from '@shared/capabilities'

// ---------------------------------------------------------------------------
// Per-conversation composer selection (WS16-6). Agent / effort / FAFO used to
// be module-level refs shared by every chat; they now live on ConversationState
// and the exported store fields are focused computed views.
// ---------------------------------------------------------------------------

function catalogAgent(id: string): AgentConfig {
  const agent = useAgentConfig().getAgentById(id)
  if (!agent) throw new Error(`test catalog missing agent ${id}`)
  return agent
}

function mockDetect(h: ApiMock, map: CapabilityMap): void {
  ;(h.api.capabilitiesDetect as ReturnType<typeof vi.fn>).mockResolvedValue(map)
}

function mockRefresh(h: ApiMock, map: CapabilityMap): void {
  ;(h.api.capabilitiesRefresh as ReturnType<typeof vi.fn>).mockResolvedValue(map)
}

const CAP_UNAVAILABLE_CURSOR: CapabilityMap = {
  'cli.claude': { id: 'cli.claude', available: true, checkedAt: 1 },
  'cli.cursor': { id: 'cli.cursor', available: false, checkedAt: 1 },
  'cli.codex': { id: 'cli.codex', available: true, checkedAt: 1 },
  'cli.pi': { id: 'cli.pi', available: true, checkedAt: 1 },
  'speech.piper': { id: 'speech.piper', available: true, checkedAt: 1 },
  'speech.whisper': { id: 'speech.whisper', available: true, checkedAt: 1 }
}

const CAP_ALL_AVAILABLE: CapabilityMap = {
  'cli.claude': { id: 'cli.claude', available: true, checkedAt: 2 },
  'cli.cursor': { id: 'cli.cursor', available: true, checkedAt: 2 },
  'cli.codex': { id: 'cli.codex', available: true, checkedAt: 2 },
  'cli.pi': { id: 'cli.pi', available: true, checkedAt: 2 },
  'speech.piper': { id: 'speech.piper', available: true, checkedAt: 2 },
  'speech.whisper': { id: 'speech.whisper', available: true, checkedAt: 2 }
}

describe('per-conversation composer selection', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let settings: ReturnType<typeof useSettingsStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    settings = useSettingsStore()
  })

  it('two chats keep independent agent and effort selections', async () => {
    const codex = catalogAgent('codex-gpt-5.4')
    const claude = catalogAgent('claude-sonnet')

    chat.currentConversationId = 'conv-A'
    chat.selectedAgent = codex
    chat.selectedEffort = 'high'

    await chat.switchConversation('conv-B')
    chat.selectedAgent = claude
    chat.selectedEffort = 'medium'

    chat.currentConversationId = 'conv-A'
    expect(chat.selectedAgent?.id).toBe('codex-gpt-5.4')
    expect(chat.selectedEffort).toBe('high')

    chat.currentConversationId = 'conv-B'
    expect(chat.selectedAgent?.id).toBe('claude-sonnet')
    expect(chat.selectedEffort).toBe('medium')
  })

  it('changing B mid-stream does not rewrite A or its running turn', async () => {
    const codex = catalogAgent('codex-gpt-5.4')
    const claude = catalogAgent('claude-sonnet')
    const aTerm = streamTerminal('conv-A')

    chat.currentConversationId = 'conv-A'
    chat.selectedAgent = codex
    chat.selectedEffort = 'high'
    chat.startAgentMessage(aTerm, 'Codex')

    await chat.switchConversation('conv-B')
    chat.selectedAgent = claude
    chat.selectedEffort = 'medium'

    chat.currentConversationId = 'conv-A'
    expect(chat.selectedAgent?.id).toBe('codex-gpt-5.4')
    expect(chat.selectedEffort).toBe('high')
    expect(chat.streamingTurnTerminalId).toBe(aTerm)
  })

  it('FAFO is per-chat and a new chat starts with it off', async () => {
    chat.currentConversationId = 'conv-A'
    chat.fafoMode = true

    await chat.switchConversation('conv-B')
    expect(chat.fafoMode).toBe(false)

    chat.currentConversationId = 'conv-A'
    expect(chat.fafoMode).toBe(true)

    chat.startNewChat()
    expect(chat.fafoMode).toBe(false)
  })

  it('new chat inherits the sticky last composer selection, not the app default', () => {
    const codex = catalogAgent('codex-gpt-5.4')
    chat.selectedAgent = codex
    chat.selectedEffort = 'high'

    expect(settings.get('chat.lastComposerSelection')).toEqual({
      agentId: 'codex-gpt-5.4',
      effort: 'high'
    })

    chat.startNewChat()
    expect(chat.selectedAgent?.id).toBe('codex-gpt-5.4')
    expect(chat.selectedEffort).toBe('high')
  })

  it('restores composer selection from SQLite and leaves FAFO off', async () => {
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'cold',
      composerSelection: { agentId: 'codex-gpt-5.4', effort: 'high' }
    })

    await chat.switchConversation('cold')
    expect(chat.selectedAgent?.id).toBe('codex-gpt-5.4')
    expect(chat.selectedEffort).toBe('high')
    expect(chat.fafoMode).toBe(false)
  })

  it('uninstalling an agent CLI bumps every conversation off that selection', async () => {
    const caps = useCapabilitiesStore()
    const cursor = catalogAgent('cursor-sonnet')

    chat.currentConversationId = 'conv-A'
    chat.selectedAgent = cursor
    await chat.switchConversation('conv-B')
    chat.selectedAgent = cursor

    mockDetect(h, CAP_UNAVAILABLE_CURSOR)
    await caps.hydrate()
    await nextTick()

    chat.currentConversationId = 'conv-A'
    expect(chat.selectedAgent?.id).not.toBe('cursor-sonnet')
    const fallbackA = chat.selectedAgent?.id

    chat.currentConversationId = 'conv-B'
    expect(chat.selectedAgent?.id).not.toBe('cursor-sonnet')
    expect(chat.selectedAgent?.id).toBe(fallbackA)

    mockRefresh(h, CAP_ALL_AVAILABLE)
    await caps.refresh()
    await nextTick()

    chat.currentConversationId = 'conv-A'
    expect(chat.selectedAgent?.id).not.toBe('cursor-sonnet')
    chat.currentConversationId = 'conv-B'
    expect(chat.selectedAgent?.id).not.toBe('cursor-sonnet')
  })
})
