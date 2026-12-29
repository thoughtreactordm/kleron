import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import {
  flushFrame,
  setupHarness,
  streamEvent,
  streamTerminal,
  type ApiMock
} from '@renderer/stores/__tests__/_harness'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import type { KleronAgentAdapter } from '@shared/adapters/types'
import type { HandoffDividerPart } from '@shared/chat'
import type { BuildHandoffResult } from '@shared/chatHandoff'

const notifyMock = vi.hoisted(() => vi.fn())
const openSettingsAtMock = vi.hoisted(() => vi.fn())

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: notifyMock }))
vi.mock('@renderer/composables/openSettingsAt', () => ({ openSettingsAt: openSettingsAtMock }))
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

import { adapterOf, resumeSessionFor, syncedMsgKey } from '../useAgentConfig'
import { useChatSend } from '../useChatSend'

const CLAUDE_OPUS = {
  id: 'claude-opus-4.6',
  label: 'Opus 4.6',
  brand: 'claude',
  model: 'claude-opus-4-6',
  cliCommand: 'claude',
  shell: 'bash',
  supportsResume: true
} as AgentConfig

const CLAUDE_SONNET = {
  ...CLAUDE_OPUS,
  id: 'claude-sonnet',
  label: 'Sonnet 4.6',
  model: 'claude-sonnet-4-6'
} as AgentConfig

const CODEX = {
  id: 'codex-gpt-5.4',
  label: 'GPT 5.4',
  brand: 'openai',
  model: 'gpt-5.4',
  cliCommand: 'codex',
  shell: 'bash',
  supportsResume: true
} as AgentConfig

const OLLAMA = {
  id: 'ollama:qwen3:8b',
  label: 'qwen3:8b',
  brand: 'ollama',
  model: 'qwen3:8b',
  cliCommand: 'ollama',
  shell: 'bash',
  supportsResume: false
} as AgentConfig

const AGY_NEON = {
  id: 'antigravity:gemini-4-neon-low',
  label: 'Gemini Neon (Low)',
  brand: 'antigravity',
  model: 'gemini-4-neon-low',
  cliCommand: 'antigravity',
  shell: 'bash',
  supportsResume: true
} as AgentConfig

const AGY_CARBON = {
  ...AGY_NEON,
  id: 'antigravity:gemini-4-carbon-high',
  label: 'Gemini Carbon (High)',
  model: 'gemini-4-carbon-high'
} as AgentConfig

function withResumeAcrossModels(agent: AgentConfig, enabled: boolean): AgentConfig {
  const base = adapterOf(agent)!
  const adapter: KleronAgentAdapter = {
    ...base,
    capabilities: { ...base.capabilities, resumeAcrossModels: enabled }
  }
  return { ...agent, adapter }
}

function queued(id: string, text: string): QueuedChatMessage {
  return { id, text, agentPrompt: text, displayContent: text, queuedAt: '2026-12-26T00:00:00Z' }
}

function userMsg(id: string, content: string): ChatMessage {
  return { id, role: 'user', content, timestamp: '2026-12-26T00:00:00Z' }
}

function agentMsg(id: string, content: string, agent: AgentConfig): ChatMessage {
  return {
    id,
    role: 'agent',
    content,
    timestamp: '2026-12-26T00:00:01Z',
    agentLabel: agent.label,
    brand: agent.brand,
    model: agent.model
  }
}

function holdSessionStart(h: ApiMock): () => void {
  let release: () => void = () => undefined
  h.api.claudeStreamStart = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  return () => release()
}

function findDividers(
  messages: readonly ChatMessage[]
): { msg: ChatMessage; part: HandoffDividerPart; index: number }[] {
  const out: { msg: ChatMessage; part: HandoffDividerPart; index: number }[] = []
  messages.forEach((msg, index) => {
    const part = msg.parts?.find((p): p is HandoffDividerPart => p.type === 'handoff-divider')
    if (part) out.push({ msg, part, index })
  })
  return out
}

describe('resumeSessionFor & syncedMsgKey (AH4, AH5)', () => {
  it('builds the brand-keyed watermark key', () => {
    expect(syncedMsgKey('claude')).toBe('claudeSyncedMsgId')
    expect(syncedMsgKey('openai')).toBe('openaiSyncedMsgId')
  })

  it('returns the brand session with nativeModelSwitch: false on exact agent match', () => {
    const res = resumeSessionFor(
      { sessionIds: { claude: 'sess-1', claudeAgentId: CLAUDE_OPUS.id } },
      CLAUDE_OPUS
    )
    expect(res).toEqual({ sessionId: 'sess-1', nativeModelSwitch: false })
  })

  it('returns nativeModelSwitch: true when resumeAcrossModels is enabled on the adapter', () => {
    const sonnetCross = withResumeAcrossModels(CLAUDE_SONNET, true)
    const res = resumeSessionFor(
      { sessionIds: { claude: 'sess-1', claudeAgentId: CLAUDE_OPUS.id } },
      sonnetCross
    )
    expect(res).toEqual({ sessionId: 'sess-1', nativeModelSwitch: true })
  })

  it('returns undefined on same-brand model mismatch when resumeAcrossModels is false', () => {
    const sonnetNoCross = withResumeAcrossModels(CLAUDE_SONNET, false)
    const res = resumeSessionFor(
      { sessionIds: { claude: 'sess-1', claudeAgentId: CLAUDE_OPUS.id } },
      sonnetNoCross
    )
    expect(res).toBeUndefined()
  })
})

describe('useChatSend: mid-chat handoff pipeline (WS73-3)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let settings: ReturnType<typeof useSettingsStore>
  let selected: AgentConfig
  let convSeq = 0
  let CONV: string

  beforeEach(() => {
    CONV = `conv-handoff-${++convSeq}`
    notifyMock.mockReset()
    openSettingsAtMock.mockReset()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    h = setupHarness()
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    h.api.usageActivity = vi.fn()
    h.api.chatCompact = vi.fn(async () => ({ ok: true }))
    settings = useSettingsStore()
    chat = useChatStore()
    selected = CLAUDE_OPUS
    vi.spyOn(chat, 'agentConfigFor').mockImplementation(() => selected)
    chat.currentConversationId = CONV
    chat.ensureConvState(CONV)
    h.api.chatGetMessages = vi.fn(async () => [...chat.getMessagesFor(CONV)])
  })

  it('first switch A -> B injects full handoff and persists handoff-divider before the user turn', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Set up the auth module'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Created src/auth.ts', CLAUDE_OPUS))
    chat.getChatSessionFor(CONV).sessionIds = {
      claude: 'sess-claude-1',
      claudeAgentId: CLAUDE_OPUS.id,
      claudeSyncedMsgId: 'a0'
    }

    selected = CODEX
    await useChatSend().sendMessage(CONV, queued('u1', 'Now add unit tests'))

    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONV,
        brand: 'openai',
        model: CODEX.model,
        resumeSessionId: undefined
      })
    )
    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONV,
        targetBrand: 'openai',
        targetAgentLabel: CODEX.label,
        excludeFromMessageId: 'u1'
      })
    )
    // No sinceMessageId on first switch
    const handoffReq = (h.api.chatBuildHandoffContext as Mock).mock.calls[0][0]
    expect(handoffReq.sinceMessageId).toBeUndefined()

    const sentPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0][1] as string
    expect(sentPrompt).toContain('<conversation_handoff')
    expect(sentPrompt).toContain('Created src/auth.ts')
    expect(sentPrompt.endsWith('Now add unit tests')).toBe(true)

    const msgs = chat.getMessagesFor(CONV)
    const dividers = findDividers(msgs)
    expect(dividers).toHaveLength(1)
    expect(dividers[0].msg.role).toBe('system')
    expect(dividers[0].part).toMatchObject({
      type: 'handoff-divider',
      fromAgentLabel: CLAUDE_OPUS.label,
      fromBrand: 'claude',
      toAgentLabel: CODEX.label,
      toBrand: 'openai',
      mode: 'verbatim',
      turnsIncluded: 2
    })
    // Divider sits immediately before the user turn that carried the handoff
    const userIdx = msgs.findIndex((m) => m.id === 'u1')
    expect(dividers[0].index).toBe(userIdx - 1)
    // Persisted via chatAddMessage with `before` referencing u1 so SQLite places it before u1
    expect(h.api.chatAddMessage).toHaveBeenCalledWith(
      CONV,
      expect.objectContaining({
        role: 'system',
        before: expect.arrayContaining(['u1']),
        parts: [expect.objectContaining({ type: 'handoff-divider', mode: 'verbatim' })]
      })
    )
  })

  it('return switch A -> B -> A resumes A natively and injects only B intervening delta turns', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Initial Claude prompt'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Initial Claude reply', CLAUDE_OPUS))
    chat.addMessageTo(CONV, userMsg('u1', 'Codex prompt'))
    chat.addMessageTo(CONV, agentMsg('a1', 'Codex reply', CODEX))
    chat.getChatSessionFor(CONV).sessionIds = {
      claude: 'sess-claude-1',
      claudeAgentId: CLAUDE_OPUS.id,
      claudeSyncedMsgId: 'a0',
      openai: 'sess-codex-1',
      openaiAgentId: CODEX.id,
      openaiSyncedMsgId: 'a1'
    }

    // Claude confirmResume requires claudeStreamIsAlive -> true after claudeStreamStart
    let started = false
    h.api.claudeStreamStart = vi.fn(async () => {
      started = true
    })
    h.api.claudeStreamIsAlive = vi.fn(async () => started)

    selected = CLAUDE_OPUS
    await useChatSend().sendMessage(CONV, queued('u2', 'Back to Claude'))

    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONV,
        brand: 'claude',
        resumeSessionId: 'sess-claude-1'
      })
    )
    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: CONV,
        targetBrand: 'claude',
        sinceMessageId: 'a0',
        excludeFromMessageId: 'u2'
      })
    )

    const sentPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0][1] as string
    expect(sentPrompt).toContain('<intervening_turns')
    expect(sentPrompt).toContain('Codex reply')
    expect(sentPrompt).not.toContain('Initial Claude reply')
    expect(sentPrompt.endsWith('Back to Claude')).toBe(true)

    const dividers = findDividers(chat.getMessagesFor(CONV))
    expect(dividers).toHaveLength(1)
    expect(dividers[0].part).toMatchObject({
      type: 'handoff-divider',
      fromAgentLabel: CODEX.label,
      fromBrand: 'openai',
      toAgentLabel: CLAUDE_OPUS.label,
      toBrand: 'claude',
      mode: 'delta'
    })
  })

  it('return switch A -> B -> A falls back cleanly to full handoff when A resume fails (lostResume)', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Initial Codex prompt'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Initial Codex reply', CODEX))
    chat.addMessageTo(CONV, userMsg('u1', 'Claude prompt'))
    chat.addMessageTo(CONV, agentMsg('a1', 'Claude reply', CLAUDE_OPUS))
    chat.getChatSessionFor(CONV).sessionIds = {
      openai: 'sess-codex-expired',
      openaiAgentId: CODEX.id,
      openaiSyncedMsgId: 'a0',
      claude: 'sess-claude-1',
      claudeAgentId: CLAUDE_OPUS.id,
      claudeSyncedMsgId: 'a1'
    }

    h.api.claudeStreamLostResume = vi.fn(async () => true)
    selected = CODEX
    await useChatSend().sendMessage(CONV, queued('u2', 'Back to Codex'))

    const handoffReq = (h.api.chatBuildHandoffContext as Mock).mock.calls[0][0]
    expect(handoffReq.sinceMessageId).toBeUndefined()
    expect(handoffReq.excludeFromMessageId).toBe('u2')

    const sentPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0][1] as string
    expect(sentPrompt).toContain('<conversation_handoff')
    expect(sentPrompt).toContain('Initial Codex reply')
    expect(sentPrompt).toContain('Claude reply')

    const dividers = findDividers(chat.getMessagesFor(CONV))
    expect(dividers).toHaveLength(1)
    expect(dividers[0].part.mode).toBe('verbatim')
  })

  it('same-brand model switch with resumeAcrossModels: true resumes natively without replay and records native-model-switch divider', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Draft the design'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Here is the design', CLAUDE_OPUS))
    chat.getChatSessionFor(CONV).sessionIds = {
      claude: 'sess-claude-1',
      claudeAgentId: CLAUDE_OPUS.id,
      claudeSyncedMsgId: 'a0'
    }

    let started = false
    h.api.claudeStreamStart = vi.fn(async () => {
      started = true
    })
    h.api.claudeStreamIsAlive = vi.fn(async () => started)

    selected = withResumeAcrossModels(CLAUDE_SONNET, true)
    await useChatSend().sendMessage(CONV, queued('u1', 'Implement it fast'))

    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        brand: 'claude',
        model: CLAUDE_SONNET.model,
        resumeSessionId: 'sess-claude-1'
      })
    )
    expect(h.api.chatBuildHandoffContext).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(
      CONV,
      'Implement it fast',
      undefined,
      'u1'
    )

    const dividers = findDividers(chat.getMessagesFor(CONV))
    expect(dividers).toHaveLength(1)
    expect(dividers[0].part).toMatchObject({
      type: 'handoff-divider',
      fromAgentLabel: CLAUDE_OPUS.label,
      fromBrand: 'claude',
      toAgentLabel: CLAUDE_SONNET.label,
      toBrand: 'claude',
      mode: 'native-model-switch',
      turnsIncluded: 0,
      estimatedTokens: 0
    })
  })

  it('same-brand model switch with resumeAcrossModels: true plus intervening other brand injects delta and records native-model-switch divider', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Opus step'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Opus done', CLAUDE_OPUS))
    chat.addMessageTo(CONV, userMsg('u1', 'Codex step'))
    chat.addMessageTo(CONV, agentMsg('a1', 'Codex done', CODEX))
    chat.getChatSessionFor(CONV).sessionIds = {
      claude: 'sess-claude-1',
      claudeAgentId: CLAUDE_OPUS.id,
      claudeSyncedMsgId: 'a0',
      openai: 'sess-codex-1',
      openaiAgentId: CODEX.id,
      openaiSyncedMsgId: 'a1'
    }

    let started = false
    h.api.claudeStreamStart = vi.fn(async () => {
      started = true
    })
    h.api.claudeStreamIsAlive = vi.fn(async () => started)

    selected = withResumeAcrossModels(CLAUDE_SONNET, true)
    await useChatSend().sendMessage(CONV, queued('u2', 'Finish with Sonnet'))

    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        model: CLAUDE_SONNET.model,
        resumeSessionId: 'sess-claude-1'
      })
    )
    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledWith(
      expect.objectContaining({ sinceMessageId: 'a0', excludeFromMessageId: 'u2' })
    )
    const sentPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0][1] as string
    expect(sentPrompt).toContain('<intervening_turns')
    expect(sentPrompt).toContain('Codex done')

    const dividers = findDividers(chat.getMessagesFor(CONV))
    expect(dividers).toHaveLength(1)
    expect(dividers[0].part.mode).toBe('native-model-switch')
    expect(dividers[0].part.payloadPreview).toContain('<intervening_turns')
  })

  it('same-brand model switch with resumeAcrossModels: false starts fresh and injects full handoff', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Opus step'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Opus done', CLAUDE_OPUS))
    chat.getChatSessionFor(CONV).sessionIds = {
      claude: 'sess-claude-1',
      claudeAgentId: CLAUDE_OPUS.id,
      claudeSyncedMsgId: 'a0'
    }

    selected = withResumeAcrossModels(CLAUDE_SONNET, false)
    await useChatSend().sendMessage(CONV, queued('u1', 'Continue on Sonnet'))

    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        model: CLAUDE_SONNET.model,
        resumeSessionId: undefined
      })
    )
    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: CONV, excludeFromMessageId: 'u1' })
    )
    const sentPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0][1] as string
    expect(sentPrompt).toContain('<conversation_handoff')
    expect(findDividers(chat.getMessagesFor(CONV))[0]?.part.mode).toBe('verbatim')
  })

  it('Antigravity same-brand model switch resumes natively when session/load succeeds, and falls back to handoff on lostResume', async () => {
    // 1. session/load succeeds: claudeStreamLostResume returns false
    chat.addMessageTo(CONV, userMsg('u0', 'Neon step'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Neon done', AGY_NEON))
    chat.getChatSessionFor(CONV).sessionIds = {
      antigravity: 'agy-sess-1',
      antigravityAgentId: AGY_NEON.id,
      antigravitySyncedMsgId: 'a0'
    }
    h.api.claudeStreamLostResume = vi.fn(async () => false)

    selected = AGY_CARBON
    await useChatSend().sendMessage(CONV, queued('u1', 'Switch to Carbon'))

    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        brand: 'antigravity',
        model: AGY_CARBON.model,
        resumeSessionId: 'agy-sess-1'
      })
    )
    expect(h.api.chatBuildHandoffContext).not.toHaveBeenCalled()
    expect(findDividers(chat.getMessagesFor(CONV))[0]?.part.mode).toBe('native-model-switch')

    // 2. session/load fails and falls back to session/new: claudeStreamLostResume returns true
    chat.getChatSessionFor(CONV).sessionIds = {
      antigravity: 'agy-sess-expired',
      antigravityAgentId: AGY_NEON.id,
      antigravitySyncedMsgId: 'a0'
    }
    h.api.claudeStreamIsAlive = vi.fn(async () => false)
    h.api.claudeStreamLostResume = vi.fn(async () => true)

    await useChatSend().sendMessage(CONV, queued('u2', 'Retry after expiry'))

    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: CONV, excludeFromMessageId: 'u2' })
    )
    const sentPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls.at(-1)?.[1] as string
    expect(sentPrompt).toContain('<conversation_handoff')
  })

  it('HTTP brand switch re-hydrates natively without injecting a prompt prefix and records verbatim divider', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Claude question'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Claude answer', CLAUDE_OPUS))

    selected = OLLAMA
    await useChatSend().sendMessage(CONV, queued('u1', 'Summarize locally'))

    expect(h.api.chatBuildHandoffContext).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(
      CONV,
      'Summarize locally',
      undefined,
      'u1'
    )

    const dividers = findDividers(chat.getMessagesFor(CONV))
    expect(dividers).toHaveLength(1)
    expect(dividers[0].part).toMatchObject({
      type: 'handoff-divider',
      fromAgentLabel: CLAUDE_OPUS.label,
      fromBrand: 'claude',
      toAgentLabel: OLLAMA.label,
      toBrand: 'ollama',
      mode: 'verbatim',
      turnsIncluded: 1
    })
  })

  it('respects chat.handoff.enabled = false and skips handoff injection and divider on agent switch', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Claude question'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Claude answer', CLAUDE_OPUS))
    vi.spyOn(settings, 'get').mockImplementation(((key: string) =>
      key === 'chat.handoff.enabled' ? false : undefined) as typeof settings.get)

    selected = CODEX
    await useChatSend().sendMessage(CONV, queued('u1', 'Fresh start'))

    expect(h.api.chatBuildHandoffContext).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledWith(CONV, 'Fresh start', undefined, 'u1')
    expect(findDividers(chat.getMessagesFor(CONV))).toHaveLength(0)
  })

  it('keeps the history of a Haiku chat that lost its session when handoffs are off', async () => {
    const haiku = { ...CLAUDE_OPUS, id: 'claude-haiku', label: 'Haiku', model: 'haiku' }
    chat.addMessageTo(CONV, userMsg('u0', 'Haiku question'))
    chat.addMessageTo(CONV, {
      ...agentMsg('a0', 'Haiku answer', haiku),
      agentLabel: 'Haiku 5.5',
      model: 'claude-haiku-5-5'
    })
    vi.spyOn(settings, 'get').mockImplementation(((key: string) =>
      key === 'chat.handoff.enabled' ? false : undefined) as typeof settings.get)

    selected = haiku
    await useChatSend().sendMessage(CONV, queued('u1', 'Carry on'))

    const sentPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0][1] as string
    expect(sentPrompt).toContain('Haiku answer')
    expect(findDividers(chat.getMessagesFor(CONV))).toHaveLength(0)
  })

  it('surfaces degraded handoff summary via non-blocking notifyError with Retry and Open settings actions', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Long discussion'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Detailed answer', CLAUDE_OPUS))

    h.api.chatBuildHandoffContext = vi.fn(async (): Promise<BuildHandoffResult> => ({
      prefix:
        '<conversation_handoff from="Opus 4.6" to="GPT 5.4" turns="1">digest</conversation_handoff>',
      mode: 'summary',
      turnsIncluded: 1,
      estimatedTokens: 320,
      usedCheckpoint: false,
      degraded: true,
      warning: 'Summary model unavailable; fell back to deterministic digest.',
      fromAgentLabel: CLAUDE_OPUS.label,
      fromBrand: 'claude'
    }))

    const onRetry = vi.fn()
    selected = CODEX
    await useChatSend().sendMessage(CONV, queued('u1', 'Carry on'), { onRetry })

    // Send still succeeds non-blockingly
    expect(h.api.claudeStreamSendUser).toHaveBeenCalledTimes(1)
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringContaining('digest'),
        description: 'Summary model unavailable; fell back to deterministic digest.',
        reportable: false,
        actions: [
          expect.objectContaining({ label: 'Retry', onClick: onRetry }),
          expect.objectContaining({ label: 'Open settings' })
        ]
      })
    )
    // Open settings action navigates to the chat settings section
    const actions = notifyMock.mock.calls[0][0].actions as Array<{
      label: string
      onClick: () => void
    }>
    actions.find((a) => a.label === 'Open settings')!.onClick()
    expect(openSettingsAtMock).toHaveBeenCalledWith({ section: 'chat' })

    const dividers = findDividers(chat.getMessagesFor(CONV))
    expect(dividers).toHaveLength(1)
    expect(dividers[0].part).toMatchObject({ mode: 'summary', degraded: true })
  })

  it('preserves owedHandoff (delta sinceMessageId) when Stop is clicked during spawn and delivers on next send', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Claude turn'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Claude answer', CLAUDE_OPUS))
    chat.addMessageTo(CONV, userMsg('u1', 'Codex turn'))
    chat.addMessageTo(CONV, agentMsg('a1', 'Codex answer', CODEX))
    chat.getChatSessionFor(CONV).sessionIds = {
      claude: 'sess-claude-1',
      claudeAgentId: CLAUDE_OPUS.id,
      claudeSyncedMsgId: 'a0',
      openai: 'sess-codex-1',
      openaiAgentId: CODEX.id,
      openaiSyncedMsgId: 'a1'
    }

    // Hold spawn so Stop lands mid-setup; after release, Claude session is alive.
    let started = false
    let releaseStart: () => void = () => undefined
    h.api.claudeStreamStart = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseStart = () => {
            started = true
            resolve()
          }
        })
    )
    h.api.claudeStreamIsAlive = vi.fn(async () => started)

    selected = CLAUDE_OPUS
    const { sendMessage } = useChatSend()
    const first = sendMessage(CONV, queued('u2', 'Stopped while resuming'))
    await vi.waitFor(() => expect(h.api.claudeStreamStart).toHaveBeenCalled())
    chat.stopCurrentTurn(CONV, { reason: 'user' })
    releaseStart()
    await first

    expect(h.api.claudeStreamSendUser).not.toHaveBeenCalled()
    expect(findDividers(chat.getMessagesFor(CONV))).toHaveLength(0)
    // Watermark must NOT have advanced during the stopped spawn
    expect(chat.getChatSessionFor(CONV).sessionIds?.[syncedMsgKey('claude')]).toBe('a0')

    // Next send reuses the now-alive session and delivers the exact owed delta
    await sendMessage(CONV, queued('u3', 'Now send for real'))

    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledWith(
      expect.objectContaining({ sinceMessageId: 'a0', excludeFromMessageId: 'u3' })
    )
    const sentPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0][1] as string
    expect(sentPrompt).toContain('<intervening_turns')
    expect(sentPrompt).toContain('Codex answer')
    expect(findDividers(chat.getMessagesFor(CONV))).toHaveLength(1)
    expect(findDividers(chat.getMessagesFor(CONV))[0].part.mode).toBe('delta')
  })

  it('defers owedHandoff when /review is sent right after switching, and delivers it on the next non-slash turn', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Build feature'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Built feature', CLAUDE_OPUS))

    let alive = false
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
    })
    h.api.claudeStreamIsAlive = vi.fn(async () => alive)
    h.api.claudeStreamGetAgent = vi.fn(async () =>
      alive ? { brand: CODEX.brand, model: CODEX.model } : null
    )

    selected = CODEX
    const { sendMessage } = useChatSend()
    await sendMessage(CONV, queued('u1', '/review Check the diff'))

    // /review must stay first in its prompt, with no handoff injected yet
    expect(h.api.chatBuildHandoffContext).not.toHaveBeenCalled()
    expect(h.api.claudeStreamSendUser).toHaveBeenNthCalledWith(
      1,
      CONV,
      '/review Check the diff',
      undefined,
      'u1'
    )
    expect(findDividers(chat.getMessagesFor(CONV))).toHaveLength(0)

    // Next non-slash turn delivers the deferred handoff and persists the divider
    await sendMessage(CONV, queued('u2', 'Fix the findings'))

    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: CONV, excludeFromMessageId: 'u2' })
    )
    const secondPrompt = (h.api.claudeStreamSendUser as Mock).mock.calls[1][1] as string
    expect(secondPrompt).toContain('<conversation_handoff')
    expect(secondPrompt.endsWith('Fix the findings')).toBe(true)
    expect(findDividers(chat.getMessagesFor(CONV))).toHaveLength(1)
  })

  it('still delivers a handoff deferred by /review when the session ended before the next message', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Build feature'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Built feature', CLAUDE_OPUS))
    let alive = false
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
    })
    h.api.claudeStreamIsAlive = vi.fn(async () => alive)
    h.api.claudeStreamLostResume = vi.fn(async () => false)

    selected = CODEX
    const { sendMessage } = useChatSend()
    await sendMessage(CONV, queued('u1', '/review Check the diff'))
    chat.addMessageTo(CONV, agentMsg('a1', 'Two findings', CODEX))
    chat.getChatSessionFor(CONV).sessionIds = { openai: 'thread-1', openaiAgentId: CODEX.id }
    alive = false // the idle timeout

    await sendMessage(CONV, queued('u2', 'Fix the findings'))
    expect(h.api.claudeStreamStart).toHaveBeenLastCalledWith(
      expect.objectContaining({ resumeSessionId: 'thread-1' })
    )
    expect((h.api.claudeStreamSendUser as Mock).mock.calls[1][1]).toContain('<conversation_handoff')
  })

  it.each(['/my-skill src/app.ts', '/plugin:audit'])(
    'sends the command %s first after switching, with the handoff still owed',
    async (text) => {
      chat.addMessageTo(CONV, userMsg('u0', 'Build feature'))
      chat.addMessageTo(CONV, agentMsg('a0', 'Built feature', CODEX))
      let alive = false
      h.api.claudeStreamStart = vi.fn(async () => {
        alive = true
      })
      h.api.claudeStreamIsAlive = vi.fn(async () => alive)

      const { sendMessage } = useChatSend()
      await sendMessage(CONV, queued('u1', text))
      expect(h.api.claudeStreamSendUser).toHaveBeenNthCalledWith(1, CONV, text, undefined, 'u1')

      await sendMessage(CONV, queued('u2', 'Go on'))
      const next = (h.api.claudeStreamSendUser as Mock).mock.calls[1][1] as string
      expect(next).toContain('<conversation_handoff')
    }
  )

  it('still hands the thread over with a message that starts with a file path', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Build feature'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Built feature', CODEX))

    await useChatSend().sendMessage(CONV, queued('u1', '/src/app.ts still fails'))

    const prompt = (h.api.claudeStreamSendUser as Mock).mock.calls[0][1] as string
    expect(prompt).toContain('<conversation_handoff')
  })

  it('keeps /compact unresumed guard intact after switching to an unresumed brand and delivers owed handoff next turn', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Claude turn'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Claude answer', CLAUDE_OPUS))

    let alive = false
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
    })
    h.api.claudeStreamIsAlive = vi.fn(async () => alive)
    h.api.claudeStreamGetAgent = vi.fn(async () =>
      alive ? { brand: CODEX.brand, model: CODEX.model } : null
    )

    selected = CODEX
    const { compactConversation, sendMessage } = useChatSend()
    await compactConversation(CONV)

    expect(h.api.chatCompact).not.toHaveBeenCalled()
    expect(notifyMock).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringContaining("couldn't be resumed") })
    )

    // Next real message still delivers the full handoff
    await sendMessage(CONV, queued('u1', 'Continue on Codex'))
    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledTimes(1)
    expect((h.api.claudeStreamSendUser as Mock).mock.calls[0][1]).toContain('<conversation_handoff')
  })

  it('allows /compact on a resumed A -> B -> A session while preserving the owed delta for the next user turn', async () => {
    chat.addMessageTo(CONV, userMsg('u0', 'Claude turn'))
    chat.addMessageTo(CONV, agentMsg('a0', 'Claude answer', CLAUDE_OPUS))
    chat.addMessageTo(CONV, userMsg('u1', 'Codex turn'))
    chat.addMessageTo(CONV, agentMsg('a1', 'Codex answer', CODEX))
    chat.getChatSessionFor(CONV).sessionIds = {
      claude: 'sess-claude-1',
      claudeAgentId: CLAUDE_OPUS.id,
      claudeSyncedMsgId: 'a0',
      openai: 'sess-codex-1',
      openaiAgentId: CODEX.id,
      openaiSyncedMsgId: 'a1'
    }

    let alive = false
    h.api.claudeStreamStart = vi.fn(async () => {
      alive = true
    })
    h.api.claudeStreamIsAlive = vi.fn(async () => alive)
    h.api.claudeStreamGetAgent = vi.fn(async () =>
      alive ? { brand: CLAUDE_OPUS.brand, model: CLAUDE_OPUS.model } : null
    )

    selected = CLAUDE_OPUS
    const { compactConversation, sendMessage } = useChatSend()
    await compactConversation(CONV, 'focus on auth')

    expect(h.api.chatCompact).toHaveBeenCalledWith(CONV, 'focus on auth')
    // Close the command turn cleanly before the next send
    chat.completeAgentMessage(streamTerminal(CONV), false)

    await sendMessage(CONV, queued('u2', 'Now continue'))
    expect(h.api.chatBuildHandoffContext).toHaveBeenCalledWith(
      expect.objectContaining({ sinceMessageId: 'a0', excludeFromMessageId: 'u2' })
    )
    expect((h.api.claudeStreamSendUser as Mock).mock.calls[0][1]).toContain('<intervening_turns')
  })

  describe('per-brand sync watermarks (AH4, §3.2)', () => {
    it('advances <brand>SyncedMsgId to the persisted agent message ID after a completed turn', async () => {
      selected = CLAUDE_OPUS
      await useChatSend().sendMessage(CONV, queued('u1', 'Hello Claude'))

      const term = streamTerminal(CONV)
      chat.ingestStreamEvent(streamEvent('agent:reasoning', term, { content: 'Hi there!' }))
      await flushFrame()
      chat.ingestStreamEvent(streamEvent('turn:end', term))
      await vi.waitFor(() =>
        expect(chat.getChatSessionFor(CONV).sessionIds?.[syncedMsgKey('claude')]).toBeDefined()
      )

      const savedAgentMsg = chat.getMessagesFor(CONV).findLast((m) => m.role === 'agent')!
      expect(chat.getChatSessionFor(CONV).sessionIds?.[syncedMsgKey('claude')]).toBe(
        savedAgentMsg.id
      )
      expect(h.api.chatUpdateConversation).toHaveBeenCalledWith(
        CONV,
        expect.objectContaining({
          sessionIds: expect.objectContaining({ claudeSyncedMsgId: savedAgentMsg.id })
        })
      )
    })

    it('advances <brand>SyncedMsgId to the user message ID when stopped after dispatch was accepted with no agent output', async () => {
      selected = CODEX
      await useChatSend().sendMessage(CONV, queued('u1', 'Start work'))

      // User stops after claudeStreamSendUser returned true, before any agent output arrived.
      chat.stopCurrentTurn(CONV, { reason: 'user' })

      expect(chat.getChatSessionFor(CONV).sessionIds?.[syncedMsgKey('openai')]).toBe('u1')
      expect(h.api.chatUpdateConversation).toHaveBeenCalledWith(
        CONV,
        expect.objectContaining({
          sessionIds: expect.objectContaining({ openaiSyncedMsgId: 'u1' })
        })
      )
    })

    it('never advances watermark on failed-to-send turns, agent errors, or unfinished saves', async () => {
      // 1. Rejected send
      h.api.claudeStreamSendUser = vi.fn(async () => false)
      selected = CLAUDE_OPUS
      await useChatSend().sendMessage(CONV, queued('u1', 'Rejected prompt'))
      await flushFrame()
      expect(chat.getChatSessionFor(CONV).sessionIds?.[syncedMsgKey('claude')]).toBeUndefined()

      // 2. Accepted send that hits agent:error
      h.api.claudeStreamSendUser = vi.fn(async () => true)
      await useChatSend().sendMessage(CONV, queued('u2', 'Errored prompt'))
      const term = streamTerminal(CONV)
      chat.ingestStreamEvent(streamEvent('agent:error', term, { message: 'boom' }))
      await flushFrame()
      expect(chat.getChatSessionFor(CONV).sessionIds?.[syncedMsgKey('claude')]).toBeUndefined()

      // 3. Stop during spawn before send was accepted
      const release = holdSessionStart(h)
      const sending = useChatSend().sendMessage(CONV, queued('u3', 'Stopped during spawn'))
      await vi.waitFor(() => expect(h.api.claudeStreamStart).toHaveBeenCalled())
      chat.stopCurrentTurn(CONV, { reason: 'user' })
      release()
      await sending
      expect(chat.getChatSessionFor(CONV).sessionIds?.[syncedMsgKey('claude')]).toBeUndefined()
    })

    it('never advances watermark when an in-flight reply is saved as unfinished = 1', async () => {
      vi.useFakeTimers()
      try {
        selected = CLAUDE_OPUS
        await useChatSend().sendMessage(CONV, queued('u1', 'Long streaming turn'))

        const term = streamTerminal(CONV)
        chat.ingestStreamEvent(
          streamEvent('agent:reasoning', term, { content: 'Partial reply...' })
        )
        await vi.advanceTimersByTimeAsync(5_500)

        expect(h.api.chatSaveUnfinished).toHaveBeenCalled()
        expect(chat.getChatSessionFor(CONV).sessionIds?.[syncedMsgKey('claude')]).toBeUndefined()
      } finally {
        vi.useRealTimers()
      }
    })
  })
})
