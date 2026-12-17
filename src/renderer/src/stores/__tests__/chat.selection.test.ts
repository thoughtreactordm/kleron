import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { setupHarness, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { useCapabilitiesStore } from '../capabilities'
import { useAgentConfig } from '../../composables/useAgentConfig'
import { useAntigravityModels } from '../../composables/useAntigravityModels'
import { useKiroModels } from '../../composables/useKiroModels'
import { EMPTY_KIRO_CATALOG, type KiroCatalogResult } from '@shared/kiroCatalog'
import type { AgentConfig } from '../../types'
import type { CapabilityMap } from '@shared/capabilities'

// ---------------------------------------------------------------------------
// Per-conversation composer selection (WS16-6). Agent / effort / FAFO / Fresh
// used to be module-level refs shared by every chat; they now live on
// ConversationState and the exported store fields are focused computed views.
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
  'cli.kiro': { id: 'cli.kiro', available: true, checkedAt: 1 },
  'cli.muse': { id: 'cli.muse', available: true, checkedAt: 1 },
  'speech.piper': { id: 'speech.piper', available: true, checkedAt: 1 },
  'speech.whisper': { id: 'speech.whisper', available: true, checkedAt: 1 }
}

const CAP_ALL_AVAILABLE: CapabilityMap = {
  'cli.claude': { id: 'cli.claude', available: true, checkedAt: 2 },
  'cli.cursor': { id: 'cli.cursor', available: true, checkedAt: 2 },
  'cli.codex': { id: 'cli.codex', available: true, checkedAt: 2 },
  'cli.kiro': { id: 'cli.kiro', available: true, checkedAt: 2 },
  'cli.muse': { id: 'cli.muse', available: true, checkedAt: 2 },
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

  it('Fresh is per-chat and a new chat seeds from the settings default', async () => {
    chat.currentConversationId = 'conv-A'
    chat.freshMode = true

    await chat.switchConversation('conv-B')
    expect(chat.freshMode).toBe(false)

    chat.currentConversationId = 'conv-A'
    expect(chat.freshMode).toBe(true)

    chat.startNewChat()
    expect(chat.freshMode).toBe(false)

    settings.set('chat.freshMode', true)
    chat.startNewChat()
    expect(chat.freshMode).toBe(true)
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

  it('restores composer selection from SQLite and leaves FAFO and Fresh off', async () => {
    settings.set('chat.freshMode', true)
    ;(h.api.chatGetConversation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'cold',
      composerSelection: { agentId: 'codex-gpt-5.4', effort: 'high' }
    })

    await chat.switchConversation('cold')
    expect(chat.selectedAgent?.id).toBe('codex-gpt-5.4')
    expect(chat.selectedEffort).toBe('high')
    expect(chat.fafoMode).toBe(false)
    expect(chat.freshMode).toBe(false)
  })

  // ── Simultaneous panels (the WS16-6 gap) ────────────────────────────────
  // The focused computeds above only isolate when focus MOVES between chats.
  // A spawned panel is visible alongside the primary and must drive its own
  // conversation without changing focus — so it addresses agent/effort/FAFO/
  // Fresh/permission mode by explicit convId through these accessors.
  it('per-conv accessors scope selection to a conversation without touching focus', () => {
    const codex = catalogAgent('codex-gpt-5.4')
    const claude = catalogAgent('claude-sonnet')

    // Primary panel is focused on conv-A.
    chat.currentConversationId = 'conv-A'
    chat.setComposerAgent('conv-A', codex)
    chat.setComposerEffort('conv-A', 'high')
    chat.setFafoFor('conv-A', true)
    chat.setFreshFor('conv-A', true)

    // Spawned panel drives conv-B while conv-A stays focused.
    chat.setComposerAgent('conv-B', claude)
    chat.setComposerEffort('conv-B', 'medium')
    chat.setFafoFor('conv-B', false)
    chat.setFreshFor('conv-B', false)

    // Focus never moved — the spawned panel's writes did not leak into A.
    expect(chat.currentConversationId).toBe('conv-A')
    expect(chat.agentConfigFor('conv-A')?.id).toBe('codex-gpt-5.4')
    expect(chat.effortFor('conv-A')).toBe('high')
    expect(chat.fafoFor('conv-A')).toBe(true)
    expect(chat.freshFor('conv-A')).toBe(true)
    expect(chat.selectedAgent?.id).toBe('codex-gpt-5.4')

    // And conv-B holds its own independent selection.
    expect(chat.agentConfigFor('conv-B')?.id).toBe('claude-sonnet')
    expect(chat.effortFor('conv-B')).toBe('medium')
    expect(chat.fafoFor('conv-B')).toBe(false)
    expect(chat.freshFor('conv-B')).toBe(false)
  })

  it('permission mode is scoped per conversation for simultaneous panels', () => {
    chat.currentConversationId = 'conv-A'
    chat.setPermissionModeFor('conv-A', 'plan')
    chat.setPermissionModeFor('conv-B', 'auto')

    expect(chat.currentConversationId).toBe('conv-A')
    expect(chat.permissionModeFor('conv-A')).toBe('plan')
    expect(chat.permissionModeFor('conv-B')).toBe('auto')
    expect(chat.focusedPermissionMode).toBe('plan')
  })

  // ── syncPermissionMode's live-control-channel gate ──────────────────────
  // Regression guard (WS-gemini-orchestration): this used to key off
  // `adapter.capabilities.nativeInteractionTools`, which happened to also mean
  // "has a live control channel" for every brand UNTIL Antigravity flipped
  // nativeInteractionTools to false (to unlock kleron_ask_user over MCP) while
  // keeping a fully live setPermissionMode(). The gate must track
  // `multiTurn === 'resume-exec'` (Codex/Cursor re-spawn per turn, no live
  // channel) instead, or Antigravity permission-mode changes silently stop
  // reaching main.
  it('pushes a permission-mode change over IPC for a stream-session brand (Antigravity)', () => {
    // useAntigravityModels' `models` ref is a module-level singleton (like
    // useOllamaModels/useCatalogModels), not pinia state -- setupHarness()
    // does not reset it, so seed it here and undo it below rather than let it
    // leak into other test files.
    const antigravityModels = useAntigravityModels().models
    antigravityModels.value = [
      { key: 'gemini-3-flash-agent', displayName: 'Gemini 3.5 Flash (High)' }
    ]
    try {
      const antigravity = catalogAgent('antigravity:gemini-3-flash-agent')
      chat.setComposerAgent('conv-A', antigravity)

      chat.setPermissionModeFor('conv-A', 'plan')

      expect(h.api.claudeStreamSetPermissionMode).toHaveBeenCalledWith('conv-A', 'plan')
    } finally {
      antigravityModels.value = []
    }
  })

  it('pushes a permission-mode change over IPC for a stream-session brand (Claude, baseline)', () => {
    const claude = catalogAgent('claude-sonnet')
    chat.setComposerAgent('conv-A', claude)

    chat.setPermissionModeFor('conv-A', 'plan')

    expect(h.api.claudeStreamSetPermissionMode).toHaveBeenCalledWith('conv-A', 'plan')
  })

  it('skips the IPC round-trip for a resume-exec brand with no live control channel (Codex)', () => {
    const codex = catalogAgent('codex-gpt-5.4')
    chat.setComposerAgent('conv-A', codex)

    chat.setPermissionModeFor('conv-A', 'plan')

    expect(h.api.claudeStreamSetPermissionMode).not.toHaveBeenCalled()
  })

  it('pushes permission-mode changes over IPC for a resume-exec brand with native planFlow (Cursor)', () => {
    const cursor = catalogAgent('cursor-composer-2.5')
    chat.setComposerAgent('conv-A', cursor)

    chat.setPermissionModeFor('conv-A', 'plan')

    expect(h.api.claudeStreamSetPermissionMode).toHaveBeenCalledWith('conv-A', 'plan')
  })

  // ── Unsent panels (the real "shared command bar" bug) ───────────────────
  // Every panel is born with a durable conversation id. Each must keep its
  // own composer selection, otherwise every unsent panel reads/writes the
  // single shared DRAFT_KEY and the command bars mirror each other.
  it('each conversation keeps an independent composer selection', async () => {
    const codex = catalogAgent('codex-gpt-5.4')
    const claude = catalogAgent('claude-sonnet')

    // Welcome-embed draft holds an explicit selection.
    chat.currentConversationId = null
    chat.selectedAgent = codex
    chat.selectedEffort = 'high'

    const convA = await chat.createConversation()
    const convB = await chat.createConversation()
    expect(convA).not.toBe(convB)

    chat.setComposerAgent(convA, codex)
    chat.setFafoFor(convA, true)
    chat.setFreshFor(convA, true)

    chat.setComposerAgent(convB, claude)
    chat.setComposerEffort(convB, 'medium')

    // Conversation A's selection is untouched by writes to B…
    expect(chat.agentConfigFor(convA)?.id).toBe('codex-gpt-5.4')
    expect(chat.fafoFor(convA)).toBe(true)
    expect(chat.freshFor(convA)).toBe(true)
    expect(chat.agentConfigFor(convB)?.id).toBe('claude-sonnet')
    expect(chat.effortFor(convB)).toBe('medium')
    expect(chat.freshFor(convB)).toBe(false)
    // …and neither leaks into the welcome draft's explicit selection.
    expect(chat.selectedAgent?.id).toBe('codex-gpt-5.4')
    expect(chat.selectedEffort).toBe('high')
  })

  it('createConversation does not steal focus from the current conversation', async () => {
    chat.currentConversationId = 'conv-focused'
    const created = await chat.createConversation('Side thread')
    expect(created).not.toBe('conv-focused')
    expect(chat.currentConversationId).toBe('conv-focused')
  })

  it('composer draft stays isolated per conversation across remount', async () => {
    const convA = await chat.createConversation('A')
    const convB = await chat.createConversation('B')
    chat.setDraftFor(convA, 'hello from A')
    chat.setDraftFor(convB, 'hello from B')

    expect(chat.draftFor(convA)).toBe('hello from A')
    expect(chat.draftFor(convB)).toBe('hello from B')
  })

  // ── Hydration vs. the panel-open placeholder ────────────────────────────
  // Opening a conversation panel (e.g. clicking an agent card) calls
  // `ensureConvState` before the panel mounts, seeding an empty placeholder.
  // `hydrateConversation` must still load persisted messages — a stale guard
  // that skipped on mere presence left the chat blank.
  it('hydrate loads persisted messages even when a placeholder state exists', async () => {
    ;(h.api.chatGetMessages as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'hello',
          timestamp: 1,
          sortOrder: 0,
          parts: []
        }
      ],
      hasMore: false,
      nextBeforeSortOrder: null
    })

    // Simulate the panel-open path seeding an empty placeholder first.
    chat.ensureConvState('conv-open')
    expect(chat.getMessagesFor('conv-open')).toHaveLength(0)

    await chat.hydrateConversation('conv-open')

    expect(chat.getMessagesFor('conv-open')).toHaveLength(1)
    expect(chat.getMessagesFor('conv-open')[0]?.content).toBe('hello')
  })

  it('hydrate is a no-op once a conversation is already hydrated', async () => {
    const getMessages = h.api.chatGetMessages as ReturnType<typeof vi.fn>
    getMessages.mockResolvedValue({
      messages: [{ id: 'm1', role: 'user', content: 'hi', timestamp: 1, sortOrder: 0, parts: [] }],
      hasMore: false,
      nextBeforeSortOrder: null
    })

    await chat.hydrateConversation('conv-twice')
    expect(getMessages).toHaveBeenCalledTimes(1)

    await chat.hydrateConversation('conv-twice')
    // Second call short-circuits on the `hydrated` flag — no re-fetch.
    expect(getMessages).toHaveBeenCalledTimes(1)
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

  it('moves a stale Kiro model to Kiro’s default, keeping the brand, and says so', async () => {
    const kiro = useKiroModels()
    kiro.catalog.value = EMPTY_KIRO_CATALOG
    const result: KiroCatalogResult = {
      catalog: {
        ...EMPTY_KIRO_CATALOG,
        models: [
          { id: 'auto', name: 'Auto', effortLevels: [] },
          { id: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', effortLevels: [] }
        ],
        defaultModel: 'auto'
      },
      health: { state: 'ok' }
    }
    let answer!: (r: KiroCatalogResult) => void
    h.api.kiroListModels = vi.fn(() => new Promise<KiroCatalogResult>((r) => (answer = r)))
    const toast = vi.fn()
    vi.stubGlobal('useToast', () => ({ add: toast }))

    // Restored before the catalog answers: kept, and discovery is asked for.
    chat.currentConversationId = 'conv-kiro'
    chat.selectedAgent = catalogAgent('kiro:retired-model')
    mockRefresh(h, CAP_ALL_AVAILABLE)
    await useCapabilitiesStore().refresh()
    await nextTick()
    expect(chat.selectedAgent?.id).toBe('kiro:retired-model')
    expect(h.api.kiroListModels).toHaveBeenCalled()

    // The catalog lands without it: Kiro's default, not the global default agent.
    answer(result)
    await vi.waitFor(() => expect(kiro.loaded.value).toBe(true))
    await nextTick()
    expect(chat.selectedAgent?.id).toBe('kiro:auto')
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Kiro model "retired-model" is no longer available' })
    )

    vi.unstubAllGlobals()
    kiro.catalog.value = EMPTY_KIRO_CATALOG
    kiro.loaded.value = false
  })

  it('preserves Antigravity selection across reload when catalog is initially empty', async () => {
    settings._data['antigravity.enabled'] = true
    const caps = useCapabilitiesStore()
    const antigravityModels = useAntigravityModels().models

    // Simulate pre-reload state: conversation has an Antigravity agent selected
    chat.currentConversationId = 'conv-ag'
    const agent = catalogAgent('antigravity:gemini-3-flash-agent')
    chat.selectedAgent = agent

    expect(chat.selectedAgent?.id).toBe('antigravity:gemini-3-flash-agent')

    // Simulate renderer reload: models ref starts empty before discovery
    antigravityModels.value = []

    // Simulate capabilities detection settling after reload
    mockRefresh(h, CAP_ALL_AVAILABLE)
    await caps.refresh()
    await nextTick()

    // Selection must NOT be clobbered to Fable 5.2 or fallback
    expect(chat.selectedAgent?.id).toBe('antigravity:gemini-3-flash-agent')
    expect(chat.selectedAgent?.metered).not.toBe(true)

    // When catalog discovery completes, display name resolves
    antigravityModels.value = [
      { key: 'gemini-3-flash-agent', displayName: 'Gemini 3.8 Flash (High)' }
    ]
    await nextTick()

    expect(chat.selectedAgent?.label).toBe('Gemini 3.8 Flash (High)')
  })

  it('falls back from an Antigravity selection while the opt-in is off', async () => {
    const caps = useCapabilitiesStore()
    chat.currentConversationId = 'conv-ag-off'
    settings._data['antigravity.enabled'] = true
    chat.selectedAgent = catalogAgent('antigravity:gemini-3-flash-agent')
    expect(chat.selectedAgent?.id).toBe('antigravity:gemini-3-flash-agent')

    settings._data['antigravity.enabled'] = false
    mockRefresh(h, CAP_ALL_AVAILABLE)
    await caps.refresh()
    await nextTick()

    expect(chat.selectedAgent?.brand).not.toBe('antigravity')
  })

  it('does not loop IPC writes or clobber selections when no agent CLI or provider is available', async () => {
    const caps = useCapabilitiesStore()
    const noneAvailable: CapabilityMap = {
      'cli.claude': { id: 'cli.claude', available: false, checkedAt: 3 },
      'cli.cursor': { id: 'cli.cursor', available: false, checkedAt: 3 },
      'cli.codex': { id: 'cli.codex', available: false, checkedAt: 3 },
      'cli.kiro': { id: 'cli.kiro', available: false, checkedAt: 3 },
      'cli.muse': { id: 'cli.muse', available: false, checkedAt: 3 },
      'speech.piper': { id: 'speech.piper', available: false, checkedAt: 3 },
      'speech.whisper': { id: 'speech.whisper', available: false, checkedAt: 3 }
    }

    chat.currentConversationId = 'conv-no-cli'
    chat.selectedAgent = catalogAgent('claude-sonnet')
    ;(h.api.settingsSet as ReturnType<typeof vi.fn>).mockClear()
    ;(h.api.chatUpdateConversation as ReturnType<typeof vi.fn>).mockClear()
    ;(h.api.settingsSet as ReturnType<typeof vi.fn>).mockImplementation(async (k, v) => {
      settings._applyChanged({ ...settings._data, [k]: v })
    })

    mockDetect(h, noneAvailable)
    await caps.hydrate()
    await nextTick()
    settings._applyChanged({ ...settings._data })
    await nextTick()

    expect(h.api.settingsSet).not.toHaveBeenCalled()
    expect(h.api.chatUpdateConversation).not.toHaveBeenCalled()
    expect(settings.get('chat.lastComposerSelection').agentId).toBe('claude-sonnet')
  })
})
