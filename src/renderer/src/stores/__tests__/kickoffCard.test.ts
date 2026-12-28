import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, openSpace, type ApiMock } from './_harness'
import {
  useKickoff,
  assembleCardPayload,
  type WikilinkResolver
} from '../../composables/useKickoff'
import { useTaskBindingsStore } from '../taskBindings'
import { useAppStore } from '../app'
import { useChatStore } from '../chat'
import { useKanbanStore } from '../kanban'
import { useSettingsStore } from '../settings'
import { useTerminalStore } from '../terminal'
import { useWorkspaceStore } from '../workspace'
import { useAgentConfig } from '../../composables/useAgentConfig'
import { useChatSend } from '../../composables/useChatSend'
import type { AgentConfig, Project } from '../../types'
import type { KanbanCard, TaskWorktreeBinding, Workstream } from '@shared/kanban'

// Card kickoff: the payload assembler (run with the no-op stub resolver) and the orphan re-kickoff
// guard, the two pieces of pure orchestration logic under unit coverage.

function makeCard(overrides: Partial<KanbanCard> = {}): KanbanCard {
  return {
    taskId: 'TASK-1',
    title: 'Wire the doohickey',
    status: 'todo',
    priority: 'none',
    labels: [],
    created: '2026-06-01T00:00:00Z',
    updated: '2026-06-01T00:00:00Z',
    order: 0,
    body: 'Do the thing.',
    extra: {},
    ...overrides
  }
}

describe('assembleCardPayload', () => {
  it('prepends the lifecycle preamble and appends the card body verbatim (stub resolver)', async () => {
    const card = makeCard({
      taskId: 'TASK-42',
      title: 'Fix login',
      body: 'Steps:\n1. Look\n2. Fix'
    })

    const payload = await assembleCardPayload(card)

    // Preamble carries identity + the gated-lifecycle rules.
    expect(payload).toContain('<task id="TASK-42">')
    expect(payload).toContain('Title: Fix login')
    expect(payload).toContain('In Review')
    expect(payload).toContain('kleron_task_in_review')
    expect(payload).toContain('kleron_task_blocked')
    expect(payload).toContain('Done is gated')
    expect(payload).toMatch(/triage/i)
    // Body is included untouched, after the preamble.
    expect(payload).toContain('Steps:\n1. Look\n2. Fix')
    expect(payload.indexOf('<task id="TASK-42">')).toBeLessThan(payload.indexOf('Steps:'))
  })

  it('leaves wikilinks intact when the resolver is the no-op stub', async () => {
    const card = makeCard({ body: 'See [[design-doc]] and [[orchestration]] for context.' })

    const payload = await assembleCardPayload(card)

    expect(payload).toContain('[[design-doc]]')
    expect(payload).toContain('[[orchestration]]')
    expect(payload).not.toContain('referenced-doc')
  })

  it('expands wikilinks through an injected resolver (the A3 seam)', async () => {
    const card = makeCard({ body: 'Background: [[design-doc]].' })
    const resolver: WikilinkResolver = (target) =>
      target === 'design-doc' ? '# Design\nThe plan.' : null

    const payload = await assembleCardPayload(card, resolver)

    expect(payload).toContain('<referenced-doc name="design-doc">')
    expect(payload).toContain('# Design\nThe plan.')
    expect(payload).not.toContain('[[design-doc]]')
  })

  it('includes ticketKey, branch, repo, and PR title/footer hints in the preamble (WS50-4)', async () => {
    const card = makeCard({
      taskId: 'TASK-99',
      title: 'Add pagination',
      repo: 'api',
      workstream: 'WS50'
    })

    const payload = await assembleCardPayload(card, undefined, {
      workstream: { tag: 'WS50', ticketKey: 'PROJ-123' },
      branch: 'feat/PROJ-123-add-pagination'
    })

    expect(payload).toContain('Ticket: PROJ-123')
    expect(payload).toContain('Branch: feat/PROJ-123-add-pagination')
    expect(payload).toContain('Repo: api')
    expect(payload).toContain('Suggested PR title: `PROJ-123: Add pagination`')
    expect(payload).toContain('Suggested PR footer: `Refs: PROJ-123`')
  })

  it('adds the Checks-first rule when hasChecks is true and omits it when absent (SH2)', async () => {
    const card = makeCard({ taskId: 'TASK-52', title: 'Harden squad' })

    const withChecks = await assembleCardPayload(card, undefined, { hasChecks: true })
    expect(withChecks).toContain('`.kleron/checks.json`')
    expect(withChecks).toContain('Do not run project-wide lint, typecheck, or test suites')

    const withoutChecks = await assembleCardPayload(card, undefined, { hasChecks: false })
    expect(withoutChecks).not.toContain('`.kleron/checks.json`')

    const defaultPayload = await assembleCardPayload(card)
    expect(defaultPayload).not.toContain('`.kleron/checks.json`')
  })
})

describe('useKickoff.kickoffCard — orphan guard (D3)', () => {
  let h: ApiMock

  function binding(taskId: string): TaskWorktreeBinding {
    return {
      taskId,
      worktreeId: 'wt-old',
      conversationId: 'c-old',
      createdAt: '2026-06-01T00:00:00Z'
    }
  }

  beforeEach(() => {
    h = setupHarness()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    useAppStore().currentProject = { path: '/proj', name: 'proj' } as Project
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns orphan-confirm-needed (and spawns nothing) when the card is already bound', async () => {
    const card = makeCard({ taskId: 'TASK-7' })
    useTaskBindingsStore().bindings = [binding('TASK-7')]
    const { kickoffCard } = useKickoff()

    const result = await kickoffCard({
      card,
      agent: { id: 'claude', label: 'Claude' } as AgentConfig
    })

    expect(result.status).toBe('orphan-confirm-needed')
    if (result.status === 'orphan-confirm-needed') {
      expect(result.existing.worktreeId).toBe('wt-old')
    }
    // Guard short-circuits before any worktree work.
    expect(h.api.worktreeCreate).not.toHaveBeenCalled()
  })

  it('bypasses the guard when force is set (proceeds to worktree creation)', async () => {
    const card = makeCard({ taskId: 'TASK-7' })
    useTaskBindingsStore().bindings = [binding('TASK-7')]
    // Fail worktree creation so we prove the guard was bypassed without driving
    // the whole stream path.
    ;(h.api.worktreeCreate as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('boom'))
    const { kickoffCard } = useKickoff()

    const result = await kickoffCard({
      card,
      agent: { id: 'claude', label: 'Claude' } as AgentConfig,
      force: true
    })

    expect(h.api.worktreeCreate).toHaveBeenCalledOnce()
    expect(result.status).toBe('error')
  })
})

describe('useKickoff.kickoffCard — branch auto-capture & multi-repo targeting (WS50-4)', () => {
  let h: ApiMock

  beforeEach(() => {
    h = setupHarness()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    useAppStore().currentProject = { path: '/ws/web', name: 'web' } as Project
    h.api.kanbanUpdateCard = vi.fn(async (_taskId: string, patch: Partial<KanbanCard>) =>
      makeCard(patch)
    )
    h.api.kanbanMoveCard = vi.fn(async () => makeCard({ status: 'in-progress' }))
    h.api.taskBindWorktree = vi.fn(
      async (input: {
        taskId: string
        worktreeId?: string | null
        conversationId?: string | null
      }) => ({
        taskId: input.taskId,
        worktreeId: input.worktreeId ?? null,
        conversationId: input.conversationId ?? null,
        createdAt: '2026-06-01T00:00:00Z'
      })
    )
    h.api.workspaceGet = vi.fn(async () => ({
      version: 1,
      name: 'monorepo',
      pmRootId: 'f-web',
      activeRepo: { kind: 'folder', folderId: 'f-web' },
      folders: [
        { id: 'f-web', name: 'web', path: '/ws/web', available: true },
        { id: 'f-api', name: 'api', path: '/ws/api', available: true }
      ]
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('pre-fills branch from workstream ticketKey, targets card.repo folder, and auto-captures card.branch', async () => {
    const ws: Workstream = {
      tag: 'WS50',
      name: 'Kanban v2',
      order: 0,
      cardCounter: 4,
      ticketKey: 'PROJ-123'
    }
    const card = makeCard({
      taskId: 'TASK-50',
      title: 'Add pagination',
      workstream: 'WS50',
      repo: 'api'
    })
    const kanbanStore = useKanbanStore()
    kanbanStore.snapshot = {
      board: { version: 5, columns: [] },
      cards: [card],
      checks: { status: 'missing' }
    }
    kanbanStore.workstreamSnapshot = {
      version: 2,
      config: {
        typeName: 'Workstream',
        typeInitial: 'W',
        numberingModel: 'integer',
        forceAssignment: false
      },
      workstreams: [ws],
      projectOverrideActive: false
    }
    await useWorkspaceStore().refresh()

    ;(h.api.worktreeCreate as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'feat-PROJ-123-add-pagination',
      branch: 'feat/PROJ-123-add-pagination',
      path: '/ws/api/.claude/worktrees/feat-PROJ-123-add-pagination',
      status: 'running',
      agentLabel: 'Claude',
      terminalId: 'stream:c1',
      createdAt: '2026-06-01T00:00:00Z'
    })

    const { kickoffCard } = useKickoff()
    const result = await kickoffCard({
      card,
      agent: {
        id: 'claude',
        label: 'Claude',
        brand: 'claude',
        supportsStreamInput: true
      } as AgentConfig
    })

    expect(result.status).toBe('started')
    expect(h.api.worktreeCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        projectPath: '/ws/api',
        folderPath: '/ws/api',
        branchName: 'feat/PROJ-123-add-pagination'
      })
    )
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/ws/api/.claude/worktrees/feat-PROJ-123-add-pagination'
      })
    )
    expect(h.api.kanbanUpdateCard).toHaveBeenCalledWith('TASK-50', {
      branch: 'feat/PROJ-123-add-pagination'
    })
  })

  it('preserves an existing card.branch instead of overwriting it', async () => {
    const card = makeCard({
      taskId: 'TASK-51',
      title: 'Fix auth',
      branch: 'fix/custom-auth'
    })
    const kanbanStore = useKanbanStore()
    kanbanStore.snapshot = {
      board: { version: 5, columns: [] },
      cards: [card],
      checks: { status: 'missing' }
    }
    ;(h.api.worktreeCreate as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: 'fix-custom-auth-2',
      branch: 'fix/custom-auth-2',
      path: '/ws/web/.claude/worktrees/fix-custom-auth-2',
      status: 'running',
      agentLabel: 'Claude',
      terminalId: 'stream:c2',
      createdAt: '2026-06-01T00:00:00Z'
    })

    const { kickoffCard } = useKickoff()
    const result = await kickoffCard({
      card,
      agent: {
        id: 'claude',
        label: 'Claude',
        brand: 'claude',
        supportsStreamInput: true
      } as AgentConfig
    })

    expect(result.status).toBe('started')
    expect(h.api.worktreeCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        branchName: 'fix/custom-auth'
      })
    )
    expect(h.api.kanbanUpdateCard).not.toHaveBeenCalled()
  })
})

describe('useKickoff.kickoffCard — composer selection seeding (WS10-20)', () => {
  let h: ApiMock

  function catalogAgent(id: string): AgentConfig {
    const agent = useAgentConfig().getAgentById(id)
    if (!agent) throw new Error(`test catalog missing agent ${id}`)
    return agent
  }

  beforeEach(() => {
    h = setupHarness()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    openSpace('/proj')
    h.api.gitHeadSha = vi.fn(async () => 'abc123')
    h.api.gitDiffNames = vi.fn(async () => [] as string[])
    h.api.kanbanUpdateCard = vi.fn(async (_taskId: string, patch: Partial<KanbanCard>) =>
      makeCard(patch)
    )
    h.api.kanbanMoveCard = vi.fn(async () => makeCard({ status: 'in-progress' }))
    h.api.taskBindWorktree = vi.fn(
      async (input: {
        taskId: string
        worktreeId?: string | null
        conversationId?: string | null
      }) => ({
        taskId: input.taskId,
        worktreeId: input.worktreeId ?? null,
        conversationId: input.conversationId ?? null,
        createdAt: '2026-06-01T00:00:00Z'
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('seeds the kickoff conversation composer with the kickoff agent and effort without changing global selection', async () => {
    const chat = useChatStore()
    const settings = useSettingsStore()
    const opus = catalogAgent('claude-opus-4.7')
    const sonnet = catalogAgent('claude-sonnet')

    // Existing chat and global sticky selection are on Opus 4.7 / high.
    chat.currentConversationId = 'conv-existing'
    chat.selectedAgent = opus
    chat.selectedEffort = 'high'
    expect(settings.get('chat.lastComposerSelection')).toEqual({
      agentId: 'claude-opus-4.7',
      effort: 'high'
    })

    const card = makeCard({ taskId: 'WS10-20', title: 'Kickoff composer seed' })
    const { kickoffCard } = useKickoff()
    const result = await kickoffCard({ card, agent: sonnet, effort: 'medium' })

    expect(result.status).toBe('started')
    if (result.status !== 'started') return
    const kickoffConvId = result.conversationId

    // Kickoff conversation's composer shows Sonnet and medium effort.
    expect(chat.agentConfigFor(kickoffConvId)?.id).toBe('claude-sonnet')
    expect(chat.effortFor(kickoffConvId)).toBe('medium')
    expect(chat.effectiveEffortFor(kickoffConvId)).toBe('medium')
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith(kickoffConvId, {
      composerSelection: { agentId: 'claude-sonnet', effort: 'medium' }
    })

    // Follow-up turn in the kickoff conversation runs on Sonnet and medium effort.
    ;(h.api.claudeStreamStart as ReturnType<typeof vi.fn>).mockClear()
    const { sendMessage } = useChatSend()
    await sendMessage(kickoffConvId, {
      id: 'follow-up-1',
      text: 'Follow up question',
      agentPrompt: 'Follow up question',
      displayContent: 'Follow up question',
      queuedAt: '2026-06-01T00:01:00Z'
    })
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: kickoffConvId,
        model: sonnet.model,
        effort: 'medium'
      })
    )

    // Existing other chats and the global sticky selection remain on Opus 4.7 / high.
    expect(chat.agentConfigFor('conv-existing')?.id).toBe('claude-opus-4.7')
    expect(chat.effortFor('conv-existing')).toBe('high')
    expect(settings.get('chat.lastComposerSelection')).toEqual({
      agentId: 'claude-opus-4.7',
      effort: 'high'
    })

    // A fresh chat opened afterward still inherits the unchanged global selection.
    const nextConvId = await chat.createConversation('Another chat')
    expect(chat.agentConfigFor(nextConvId)?.id).toBe('claude-opus-4.7')
    expect(chat.effortFor(nextConvId)).toBe('high')
  })

  it("starts the session as the kickoff agent's brand and records it on the chat", async () => {
    const muse = {
      id: 'muse:m-1',
      label: 'Muse M1',
      model: 'm-1',
      brand: 'muse'
    } as AgentConfig
    const { kickoffCard } = useKickoff()
    const result = await kickoffCard({ card: makeCard(), agent: muse })

    expect(result.status).toBe('started')
    if (result.status !== 'started') return
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'm-1', brand: 'muse', agentLabel: 'Muse M1' })
    )
    expect(useChatStore().getChatSessionFor(result.conversationId)).toMatchObject({
      agentId: 'muse:m-1',
      brand: 'muse'
    })
  })

  it('runs an HTTP model in the built-in session instead of a terminal command', async () => {
    const openTab = vi.spyOn(useTerminalStore(), 'openTab')
    const agent = {
      id: 'ollama:qwen3',
      label: 'qwen3',
      model: 'qwen3',
      brand: 'ollama',
      cliCommand: 'ollama',
      supportsStreamInput: false
    } as AgentConfig
    const { kickoff, kickoffCard } = useKickoff()

    expect((await kickoffCard({ card: makeCard(), agent })).status).toBe('started')
    await kickoff({ agent, prompt: 'hello' })

    expect(h.api.claudeStreamStart).toHaveBeenCalledTimes(2)
    expect(h.api.claudeStreamStart).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'qwen3', brand: 'ollama' })
    )
    expect(openTab).not.toHaveBeenCalled()
  })

  it('clears the kickoff conversation effort to Default when kickoff omits effort, leaving global effort intact', async () => {
    const chat = useChatStore()
    const settings = useSettingsStore()
    const opus = catalogAgent('claude-opus-4.7')
    const sonnet = catalogAgent('claude-sonnet')

    chat.currentConversationId = 'conv-existing'
    chat.selectedAgent = opus
    chat.selectedEffort = 'high'

    const card = makeCard({ taskId: 'WS10-21', title: 'Kickoff default effort' })
    const { kickoffCard } = useKickoff()
    const result = await kickoffCard({ card, agent: sonnet })

    expect(result.status).toBe('started')
    if (result.status !== 'started') return

    expect(chat.agentConfigFor(result.conversationId)?.id).toBe('claude-sonnet')
    expect(chat.effortFor(result.conversationId)).toBeNull()
    expect(settings.get('chat.lastComposerSelection')).toEqual({
      agentId: 'claude-opus-4.7',
      effort: 'high'
    })
  })
})
