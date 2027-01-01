// Reactive Pinia store for Hub Missions: hydrates from SQLite IPC, tracks live mission/milestone
// updates, owns Mission draft mode & the pre-start confirmation gate, and exposes lookups for
// Hub threads, SideChat, and In-Space surfacing. Kept free of `.vue` imports.

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type {
  MilestoneStatus,
  MilestoneTargetKind,
  MissionChildEvent,
  MissionMilestoneRecord,
  MissionSettlementMode,
  MissionSettlementRequest,
  MissionSettlementResult,
  MissionStatus,
  MissionWithMilestones
} from '@shared/missions'

export interface ProposedMissionMilestone {
  title: string
  targetKind: MilestoneTargetKind
  spaceId?: string
  familiarId?: string
}

export interface PendingMissionDraft {
  conversationId: string
  goal: string
  proposedMilestones: ProposedMissionMilestone[]
}

export interface MissionChildLookup {
  mission: MissionWithMilestones
  milestone: MissionMilestoneRecord
}

const ACTIVE_MISSION_STATUSES: ReadonlySet<MissionStatus> = new Set([
  'active',
  'paused',
  'interrupted'
])

const SETTLED_WORKTREE_STATUSES = new Set(['merged', 'cleaned', 'discarded'])

export function deriveMissionTitle(goal: string): string {
  const firstLine = goal.trim().split(/\r?\n/)[0]?.replace(/\s+/g, ' ').trim()
  if (!firstLine) return 'Untitled Mission'
  return firstLine.length > 64 ? `${firstLine.slice(0, 63).trimEnd()}…` : firstLine
}

export function buildMissionKickoffPrompt(mission: MissionWithMilestones): string {
  const lines = [
    `Start Mission "${mission.title}" (missionId: ${mission.id}).`,
    `Goal: ${mission.goal || mission.title}`
  ]
  if (mission.milestones.length > 0) {
    lines.push('', 'Approved milestones:')
    for (const ms of mission.milestones) {
      const target =
        ms.targetKind === 'familiar'
          ? `familiar:${ms.familiarId ?? 'unassigned'}`
          : `space:${ms.spaceId ?? 'unassigned'}`
      lines.push(`- ${ms.title} (${target})`)
    }
  }
  lines.push(
    '',
    'Plan and execute the milestones in isolated worktrees, tracking progress on this Mission.'
  )
  return lines.join('\n')
}

export function isMilestoneActiveInSpace(
  milestone: MissionMilestoneRecord,
  spaceId: string
): boolean {
  if (milestone.spaceId !== spaceId) return false
  if (milestone.status === 'running' || milestone.status === 'needs-you') return true
  if (
    milestone.worktreePath &&
    (!milestone.settlementStatus || !SETTLED_WORKTREE_STATUSES.has(milestone.settlementStatus))
  ) {
    return true
  }
  return false
}

function eventKindToMilestoneStatus(kind: MissionChildEvent['kind']): MilestoneStatus {
  switch (kind) {
    case 'needs-you':
      return 'needs-you'
    case 'completed':
      return 'done'
    case 'failed':
      return 'failed'
    case 'interrupted':
      return 'interrupted'
  }
}

export const useMissionsStore = defineStore('missions', () => {
  const missions = ref<MissionWithMilestones[]>([])
  const hydrated = ref(false)
  const lastEvent = ref<MissionChildEvent | null>(null)
  const missionDraftMode = ref(false)
  const pendingDraft = ref<PendingMissionDraft | null>(null)
  const settlingByMilestone = ref<Record<string, MissionSettlementMode | null>>({})

  let initialized = false
  const unsubscribers: Array<() => void> = []

  function upsertMission(record: MissionWithMilestones): void {
    const idx = missions.value.findIndex((m) => m.id === record.id)
    if (idx === -1) {
      missions.value = [record, ...missions.value]
    } else {
      const next = [...missions.value]
      next[idx] = record
      missions.value = next
    }
  }

  function applyMissionEvent(event: MissionChildEvent): void {
    lastEvent.value = event
    const idx = missions.value.findIndex((m) => m.id === event.missionId)
    if (idx === -1) {
      void refresh()
      return
    }
    const existing = missions.value[idx]
    const nextStatus = eventKindToMilestoneStatus(event.kind)
    const milestones = existing.milestones.map((ms) => {
      if (ms.id !== event.milestoneId) return ms
      return {
        ...ms,
        status: nextStatus,
        ...(event.childChatId ? { childChatId: event.childChatId } : {}),
        ...(event.summary !== undefined ? { summary: event.summary } : {}),
        ...(event.error !== undefined ? { error: event.error } : {})
      }
    })
    let missionStatus: MissionStatus = existing.status
    if (event.kind === 'interrupted') {
      missionStatus = 'interrupted'
    } else if (event.autoResumePaused) {
      missionStatus = 'paused'
    }
    upsertMission({
      ...existing,
      status: missionStatus,
      ...(event.autoResumePaused ? { autoResume: false } : {}),
      ...(event.pauseReason !== undefined ? { pauseReason: event.pauseReason } : {}),
      milestones
    })
  }

  async function refresh(): Promise<void> {
    if (typeof window === 'undefined' || !window.api?.missionList) {
      hydrated.value = true
      return
    }
    try {
      const list = await window.api.missionList()
      if (Array.isArray(list)) {
        missions.value = list
      }
    } catch (err) {
      console.warn('[missions] could not load missions', err)
    } finally {
      hydrated.value = true
    }
  }

  function init(): void {
    if (initialized) return
    initialized = true
    if (typeof window !== 'undefined' && window.api) {
      if (window.api.onMissionChanged) {
        unsubscribers.push(window.api.onMissionChanged(() => void refresh()))
      }
      if (window.api.onMissionEvent) {
        unsubscribers.push(window.api.onMissionEvent((event) => applyMissionEvent(event)))
      }
    }
    void refresh()
  }

  function ensureLoaded(): void {
    if (!initialized) init()
  }

  function destroy(): void {
    for (const off of unsubscribers.splice(0)) off()
    initialized = false
  }

  function missionById(missionId: string | null | undefined): MissionWithMilestones | null {
    if (!missionId) return null
    return missions.value.find((m) => m.id === missionId) ?? null
  }

  function missionForConversation(
    conversationId: string | null | undefined
  ): MissionWithMilestones | null {
    if (!conversationId) return null
    return missions.value.find((m) => m.conversationId === conversationId) ?? null
  }

  function missionForChildChat(chatId: string | null | undefined): MissionChildLookup | null {
    if (!chatId) return null
    for (const mission of missions.value) {
      const milestone = mission.milestones.find((ms) => ms.childChatId === chatId)
      if (milestone) return { mission, milestone }
    }
    return null
  }

  function activeMissionsForSpace(spaceId: string | null | undefined): MissionWithMilestones[] {
    if (!spaceId) return []
    return missions.value.filter(
      (mission) =>
        ACTIVE_MISSION_STATUSES.has(mission.status) &&
        mission.milestones.some((ms) => isMilestoneActiveInSpace(ms, spaceId))
    )
  }

  function pendingDraftFor(conversationId: string | null | undefined): PendingMissionDraft | null {
    const draft = pendingDraft.value
    if (!draft) return null
    const key = conversationId ?? ''
    return draft.conversationId === key ? draft : null
  }

  function enterMissionDraftMode(): void {
    missionDraftMode.value = true
  }

  function cancelMissionDraftMode(): void {
    missionDraftMode.value = false
  }

  function submitMissionDraft(
    conversationId: string,
    goal: string,
    proposedMilestones: ProposedMissionMilestone[] = []
  ): PendingMissionDraft {
    const draft: PendingMissionDraft = {
      conversationId,
      goal: goal.trim(),
      proposedMilestones: [...proposedMilestones]
    }
    missionDraftMode.value = false
    pendingDraft.value = draft
    return draft
  }

  function dismissMissionDraft(): void {
    pendingDraft.value = null
  }

  async function confirmStartMission(
    draft?: PendingMissionDraft | null
  ): Promise<MissionWithMilestones | null> {
    const target = draft ?? pendingDraft.value
    if (!target) return null
    const created = await window.api.missionCreate({
      conversationId: target.conversationId,
      title: deriveMissionTitle(target.goal),
      goal: target.goal,
      status: 'active'
    })
    const addedMilestones: MissionMilestoneRecord[] = [...(created.milestones ?? [])]
    for (let i = 0; i < target.proposedMilestones.length; i++) {
      const ms = target.proposedMilestones[i]
      const record = await window.api.missionAddMilestone({
        missionId: created.id,
        ordinal: i,
        title: ms.title,
        status: 'queued',
        targetKind: ms.targetKind,
        spaceId: ms.spaceId ?? null,
        familiarId: ms.familiarId ?? null
      })
      if (record) addedMilestones.push(record)
    }
    const full: MissionWithMilestones = {
      ...created,
      milestones: addedMilestones
    }
    upsertMission(full)
    pendingDraft.value = null
    missionDraftMode.value = false
    return full
  }

  async function toggleAutoResume(
    missionId: string,
    enabled: boolean
  ): Promise<MissionWithMilestones | null> {
    const updated = await window.api.missionSetAutoResume(missionId, enabled)
    if (updated) {
      upsertMission(updated)
      return updated
    }
    const existing = missionById(missionId)
    if (existing) {
      const patched: MissionWithMilestones = {
        ...existing,
        autoResume: enabled,
        pauseReason: enabled ? null : (existing.pauseReason ?? 'user')
      }
      upsertMission(patched)
      return patched
    }
    return null
  }

  async function resumeMission(missionId: string): Promise<MissionWithMilestones | null> {
    const updated = await window.api.missionResume(missionId)
    if (updated) {
      upsertMission(updated)
      return updated
    }
    const existing = missionById(missionId)
    if (existing) {
      const patched: MissionWithMilestones = {
        ...existing,
        status: 'active',
        autoResume: true,
        autoTurnCount: 0,
        pauseReason: null
      }
      upsertMission(patched)
      return patched
    }
    return null
  }

  async function settleMilestone(
    input: MissionSettlementRequest
  ): Promise<MissionSettlementResult> {
    settlingByMilestone.value = {
      ...settlingByMilestone.value,
      [input.milestoneId]: input.mode
    }
    try {
      const result = await window.api.missionSettle(input)
      if (result?.status) {
        const mission = missionById(input.missionId)
        if (mission) {
          upsertMission({
            ...mission,
            milestones: mission.milestones.map((ms) =>
              ms.id === input.milestoneId ? { ...ms, settlementStatus: result.status } : ms
            )
          })
        }
      }
      void refresh()
      return result
    } finally {
      settlingByMilestone.value = {
        ...settlingByMilestone.value,
        [input.milestoneId]: null
      }
    }
  }

  return {
    missions,
    hydrated,
    lastEvent,
    missionDraftMode,
    pendingDraft,
    settlingByMilestone,
    init,
    ensureLoaded,
    destroy,
    refresh,
    missionById,
    missionForConversation,
    missionForChildChat,
    activeMissionsForSpace,
    pendingDraftFor,
    enterMissionDraftMode,
    cancelMissionDraftMode,
    submitMissionDraft,
    dismissMissionDraft,
    confirmStartMission,
    toggleAutoResume,
    resumeMission,
    settleMilestone
  }
})
