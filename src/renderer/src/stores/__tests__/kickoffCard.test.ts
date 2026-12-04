import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import {
  useKickoff,
  assembleCardPayload,
  assemblePlanningPayload,
  type WikilinkResolver
} from '../../composables/useKickoff'
import { useTaskBindingsStore } from '../taskBindings'
import { useAppStore } from '../app'
import type { AgentConfig, Project } from '../../types'
import type { KanbanCard, TaskWorktreeBinding } from '@shared/kanban'

// ---------------------------------------------------------------------------
// D3: card kickoff — payload assembler (with the no-op stub resolver) and the
// orphan re-kickoff guard. These lock the two pieces of pure orchestration logic
// the spec calls out for unit coverage.
// ---------------------------------------------------------------------------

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

  it('puts the spec context between the preamble and the task details', async () => {
    const card = makeCard({ body: 'Steps.' })

    const payload = await assembleCardPayload(card, undefined, {
      spec: {
        ref: 'spec-x#K5',
        doc: 'spec-x',
        found: true,
        title: 'K5 · Cite sections',
        excerpt: 'Cards cite sections.',
        truncated: false
      }
    })

    const spec = payload.indexOf('## Spec section')
    expect(spec).toBeGreaterThan(payload.indexOf('Done is gated'))
    expect(spec).toBeLessThan(payload.indexOf('## Task details'))
    expect(payload).toContain('Cards cite sections.')
    expect(payload.indexOf('## Task details')).toBeLessThan(payload.indexOf('Steps.'))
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

describe('assemblePlanningPayload (WS43-12)', () => {
  it('cuts a spec-pointing card from its section and names kleron_plan_propose', async () => {
    const out = await assemblePlanningPayload(
      makeCard({ taskId: 'TASK-9', specRef: 'spec-x#K6', workstream: 'WS1' }),
      'spec-x'
    )
    expect(out).toContain('<task id="TASK-9">')
    expect(out).toContain('## Card details\nDo the thing.')
    expect(out).toContain('`spec-x#K6`')
    expect(out).toContain('cut that section')
    expect(out).toContain('`kleron_plan_propose` exactly once')
    expect(out).toContain('`taskId` `TASK-9`')
    // A planning chat doesn't get the work lifecycle.
    expect(out).not.toContain('kleron_task_in_review')
  })

  it("expands a rough card and plans in the workstream's spec", async () => {
    const out = await assemblePlanningPayload(makeCard({ workstream: 'WS1' }), 'spec-ws1')
    expect(out).toContain('expand the idea')
    expect(out).toContain("`spec` is `spec-ws1`, the workstream's spec")
  })
})

describe('useKickoff.kickoffCard — planning (WS43-12)', () => {
  let h: ApiMock

  beforeEach(() => {
    h = setupHarness()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    useAppStore().currentProject = { path: '/proj', name: 'proj' } as Project
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('still refuses a card bound to a worktree', async () => {
    useTaskBindingsStore().bindings = [
      { taskId: 'TASK-7', worktreeId: 'wt-old', conversationId: 'c-old', createdAt: '' }
    ]
    const { kickoffCard } = useKickoff()
    const result = await kickoffCard({
      card: makeCard({ taskId: 'TASK-7' }),
      agent: { id: 'claude', label: 'Claude' } as AgentConfig,
      planning: true
    })
    expect(result.status).toBe('orphan-confirm-needed')
  })

  it('re-plans a chat-only card without cutting a worktree', async () => {
    useTaskBindingsStore().bindings = [
      { taskId: 'TASK-7', worktreeId: null, conversationId: 'c-old', createdAt: '' }
    ]
    const { kickoffCard } = useKickoff()
    await kickoffCard({
      card: makeCard({ taskId: 'TASK-7', status: 'agent-planning' }),
      agent: { id: 'claude', label: 'Claude' } as AgentConfig,
      planning: true
    })
    expect(h.api.worktreeCreate).not.toHaveBeenCalled()
  })
})
