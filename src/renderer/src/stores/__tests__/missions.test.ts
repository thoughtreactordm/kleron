import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type {
  MissionChildEvent,
  MissionMilestoneRecord,
  MissionWithMilestones
} from '@shared/missions'
import { buildMissionKickoffPrompt, deriveMissionTitle, useMissionsStore } from '../missions'

function makeMilestone(
  overrides: Partial<MissionMilestoneRecord> & { id: string; missionId: string }
): MissionMilestoneRecord {
  return {
    ordinal: 0,
    title: 'Implement feature',
    status: 'queued',
    targetKind: 'space',
    spaceId: 'space-a',
    familiarId: null,
    childChatId: null,
    worktreePath: null,
    branchName: null,
    cardId: null,
    settlementStatus: null,
    summary: null,
    error: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

function makeMission(
  overrides: Partial<MissionWithMilestones> & { id: string; conversationId: string }
): MissionWithMilestones {
  return {
    title: 'Ship OAuth',
    goal: 'Add OAuth login across API and web',
    status: 'active',
    autoResume: true,
    autoTurnCount: 0,
    pauseReason: null,
    createdAt: 1000,
    updatedAt: 1000,
    milestones: [],
    ...overrides
  }
}

describe('useMissionsStore', () => {
  let changedCb: (() => void) | null = null
  let eventCb: ((event: MissionChildEvent) => void) | null = null
  let api: Record<string, ReturnType<typeof vi.fn>>

  beforeEach(() => {
    setActivePinia(createPinia())
    changedCb = null
    eventCb = null
    api = {
      missionList: vi.fn(async () => []),
      missionCreate: vi.fn(async (input) =>
        makeMission({
          id: input.id ?? 'mission-new',
          conversationId: input.conversationId,
          title: input.title,
          goal: input.goal ?? '',
          status: input.status ?? 'active'
        })
      ),
      missionAddMilestone: vi.fn(async (input) =>
        makeMilestone({
          id: `ms-${input.ordinal ?? 0}`,
          missionId: input.missionId,
          ordinal: input.ordinal ?? 0,
          title: input.title,
          targetKind: input.targetKind ?? 'space',
          spaceId: input.spaceId ?? null,
          familiarId: input.familiarId ?? null
        })
      ),
      missionSetAutoResume: vi.fn(async (missionId: string, autoResume: boolean) =>
        makeMission({
          id: missionId,
          conversationId: 'conv-hub-1',
          autoResume,
          pauseReason: autoResume ? null : 'user'
        })
      ),
      missionResume: vi.fn(async (missionId: string) =>
        makeMission({
          id: missionId,
          conversationId: 'conv-hub-1',
          status: 'active',
          autoResume: true,
          autoTurnCount: 0,
          pauseReason: null
        })
      ),
      missionSettle: vi.fn(async () => ({ ok: true, mode: 'merge', status: 'merged' })),
      onMissionChanged: vi.fn((cb: () => void) => {
        changedCb = cb
        return () => {
          changedCb = null
        }
      }),
      onMissionEvent: vi.fn((cb: (event: MissionChildEvent) => void) => {
        eventCb = cb
        return () => {
          eventCb = null
        }
      })
    }
    ;(globalThis as unknown as { window: { api: unknown } }).window = { api }
  })

  afterEach(() => {
    useMissionsStore().destroy()
    vi.restoreAllMocks()
  })

  it('hydrates from missionList and reacts to onMissionChanged and onMissionEvent', async () => {
    const initial = makeMission({
      id: 'm1',
      conversationId: 'conv-hub-1',
      milestones: [
        makeMilestone({
          id: 'ms1',
          missionId: 'm1',
          title: 'API endpoints',
          status: 'running',
          spaceId: 'space-a',
          childChatId: 'child-1'
        })
      ]
    })
    api.missionList.mockResolvedValueOnce([initial])

    const store = useMissionsStore()
    store.init()
    await vi.waitFor(() => expect(store.hydrated).toBe(true))

    expect(store.missionForConversation('conv-hub-1')?.id).toBe('m1')
    expect(store.missionForChildChat('child-1')).toEqual({
      mission: initial,
      milestone: initial.milestones[0]
    })

    // Live mission:event patches milestone status & auto-resume pause immediately.
    eventCb?.({
      missionId: 'm1',
      milestoneId: 'ms1',
      conversationId: 'conv-hub-1',
      childChatId: 'child-1',
      kind: 'failed',
      error: 'Tests failed',
      autoResumePaused: true,
      pauseReason: 'child-failed'
    })

    const patched = store.missionForConversation('conv-hub-1')!
    expect(patched.status).toBe('paused')
    expect(patched.autoResume).toBe(false)
    expect(patched.pauseReason).toBe('child-failed')
    expect(patched.milestones[0].status).toBe('failed')
    expect(patched.milestones[0].error).toBe('Tests failed')

    // mission:changed reloads authoritative state from main.
    const refreshed = makeMission({
      id: 'm1',
      conversationId: 'conv-hub-1',
      status: 'completed',
      milestones: [
        makeMilestone({
          id: 'ms1',
          missionId: 'm1',
          status: 'done',
          spaceId: 'space-a',
          childChatId: 'child-1'
        })
      ]
    })
    api.missionList.mockResolvedValueOnce([refreshed])
    changedCb?.()
    await vi.waitFor(() =>
      expect(store.missionForConversation('conv-hub-1')?.status).toBe('completed')
    )
  })

  it('manages draft mode, pre-start confirmation gate, and mission creation with milestones', async () => {
    const store = useMissionsStore()
    expect(store.missionDraftMode).toBe(false)
    expect(store.pendingDraft).toBeNull()

    store.enterMissionDraftMode()
    expect(store.missionDraftMode).toBe(true)

    store.cancelMissionDraftMode()
    expect(store.missionDraftMode).toBe(false)

    store.enterMissionDraftMode()
    const draft = store.submitMissionDraft('conv-hub-1', '  Ship unified auth across spaces  ', [
      { title: 'Backend OAuth', targetKind: 'space', spaceId: 'space-api' },
      { title: 'Update docs', targetKind: 'familiar', familiarId: 'vivi' }
    ])
    expect(store.missionDraftMode).toBe(false)
    expect(store.pendingDraft).toEqual(draft)
    expect(store.pendingDraftFor('conv-hub-1')).toEqual(draft)
    expect(store.pendingDraftFor('conv-other')).toBeNull()

    const created = await store.confirmStartMission()
    expect(created).not.toBeNull()
    expect(api.missionCreate).toHaveBeenCalledWith({
      conversationId: 'conv-hub-1',
      title: 'Ship unified auth across spaces',
      goal: 'Ship unified auth across spaces',
      status: 'active'
    })
    expect(api.missionAddMilestone).toHaveBeenCalledTimes(2)
    expect(store.pendingDraft).toBeNull()
    expect(store.missionForConversation('conv-hub-1')?.milestones).toHaveLength(2)

    const kickoff = buildMissionKickoffPrompt(created!)
    expect(kickoff).toContain('Ship unified auth across spaces')
    expect(kickoff).toContain('Backend OAuth')
    expect(kickoff).toContain('familiar:vivi')
  })

  it('filters activeMissionsForSpace to active missions with running, needs-you, or unsettled worktrees', () => {
    const store = useMissionsStore()
    store.missions = [
      makeMission({
        id: 'm-running',
        conversationId: 'c1',
        title: 'Running Mission',
        status: 'active',
        milestones: [
          makeMilestone({
            id: 'ms1',
            missionId: 'm-running',
            spaceId: 'space-a',
            status: 'running'
          })
        ]
      }),
      makeMission({
        id: 'm-worktree',
        conversationId: 'c2',
        title: 'Worktree Mission',
        status: 'active',
        milestones: [
          makeMilestone({
            id: 'ms2',
            missionId: 'm-worktree',
            spaceId: 'space-a',
            status: 'done',
            worktreePath: '/tmp/wt-a',
            settlementStatus: 'unsettled'
          })
        ]
      }),
      makeMission({
        id: 'm-settled',
        conversationId: 'c3',
        title: 'Settled Worktree Mission',
        status: 'active',
        milestones: [
          makeMilestone({
            id: 'ms3',
            missionId: 'm-settled',
            spaceId: 'space-a',
            status: 'done',
            worktreePath: '/tmp/wt-settled',
            settlementStatus: 'merged'
          })
        ]
      }),
      makeMission({
        id: 'm-completed',
        conversationId: 'c4',
        title: 'Completed Mission',
        status: 'completed',
        milestones: [
          makeMilestone({
            id: 'ms4',
            missionId: 'm-completed',
            spaceId: 'space-a',
            status: 'running'
          })
        ]
      })
    ]

    expect(store.activeMissionsForSpace('space-a').map((m) => m.id)).toEqual([
      'm-running',
      'm-worktree'
    ])
    expect(store.activeMissionsForSpace('space-b')).toEqual([])
    expect(store.activeMissionsForSpace(null)).toEqual([])
  })

  it('toggles auto-resume and explicitly resumes paused/interrupted missions', async () => {
    const store = useMissionsStore()
    store.missions = [
      makeMission({
        id: 'm1',
        conversationId: 'conv-hub-1',
        status: 'interrupted',
        autoResume: false,
        pauseReason: 'app-restart'
      })
    ]

    await store.toggleAutoResume('m1', false)
    expect(api.missionSetAutoResume).toHaveBeenCalledWith('m1', false)
    expect(store.missionById('m1')?.autoResume).toBe(false)

    await store.resumeMission('m1')
    expect(api.missionResume).toHaveBeenCalledWith('m1')
    expect(store.missionById('m1')?.status).toBe('active')
    expect(store.missionById('m1')?.autoResume).toBe(true)
    expect(store.missionById('m1')?.pauseReason).toBeNull()
  })

  it('derives clean titles from multiline or long goals', () => {
    expect(deriveMissionTitle('')).toBe('Untitled Mission')
    expect(deriveMissionTitle('Line one\nLine two')).toBe('Line one')
    expect(deriveMissionTitle('a'.repeat(80)).length).toBeLessThanOrEqual(64)
  })
})
