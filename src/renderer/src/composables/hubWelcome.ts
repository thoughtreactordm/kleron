// Calm Pulse empty state for the Hub chat: a single human-voice catch-up sentence with clickable
// space and mission links when work is waiting or running, or a quiet prompt when everything is
// calm. `buildHubWelcome` is pure so copy and entity selection can be unit-tested; `useHubWelcome`
// feeds it from live Hub stores.

import { getActivePinia } from 'pinia'
import { computed, type ComputedRef } from 'vue'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useMissionsStore } from '@renderer/stores/missions'
import type { MilestoneStatus, MissionStatus } from '@shared/missions'

export type HubPulseSegment =
  | { kind: 'text'; text: string }
  | { kind: 'space'; spaceId: string; name: string }
  | { kind: 'mission'; missionId: string; conversationId: string; title: string }

export interface HubWelcomeSpace {
  id: string
  name: string
  live: boolean
  agents?: readonly { name: string; step: string; conversationId?: string }[]
}

export interface HubWelcomeNeedsYouItem {
  spaceId: string
  createdAt: number
  actionText?: string
  conversationId?: string
  target?: { kind: 'conversation'; conversationId: string } | { kind: string }
}

export interface HubWelcomeMissionMilestone {
  id: string
  title: string
  status: MilestoneStatus
  spaceId?: string | null
  childChatId?: string | null
  summary?: string | null
  error?: string | null
  updatedAt?: number
}

export interface HubWelcomeMission {
  id: string
  conversationId: string
  title: string
  status: MissionStatus
  pauseReason?: string | null
  createdAt?: number
  updatedAt?: number
  milestones: readonly HubWelcomeMissionMilestone[]
}

export interface HubWelcomeInput {
  /** Every registered space, most recently opened first. */
  spaces: readonly HubWelcomeSpace[]
  /** The Needs-you feed across live spaces (and squad asks). */
  needsYou: readonly HubWelcomeNeedsYouItem[]
  /** Active, paused, or interrupted Hub Missions with their milestones. */
  missions?: readonly HubWelcomeMission[]
}

export interface HubPulseWelcome {
  /** True when 0 waiting items and 0 running jobs across live spaces and Missions. */
  quiet: boolean
  /** Calm heading shown in the quiet state. */
  quietHeading: string
  /** Single human-voice catch-up sentence with clickable space/mission links (empty when quiet). */
  segments: HubPulseSegment[]
  /** Plain-text rendering of the catch-up sentence (or quiet heading when quiet). */
  summaryText: string
  /** Total waiting items across live spaces, Familiars, and Missions. */
  waitingCount: number
  /** Total running jobs across live spaces and active Mission milestones. */
  runningCount: number
  /** Number of live spaces. */
  liveCount: number
  /** First running live space id (used by the Pulse Pill when waiting === 0 && running > 0). */
  firstActiveSpaceId: string | null
  /** Active conversation id for `firstActiveSpaceId`, when known. */
  firstActiveConversationId: string | null
}

type PulseEntity =
  | {
      kind: 'space'
      spaceId: string
      name: string
      createdAt: number
      actionText?: string
      count: number
    }
  | {
      kind: 'mission'
      missionId: string
      conversationId: string
      title: string
      createdAt: number
      actionText?: string
      count: number
    }

const MAX_NAMED_ENTITIES = 3
const ACTION_MAX_CHARS = 72
export const QUIET_HEADING = 'What would you like to work on?'

function cleanAction(text?: string | null): string | undefined {
  if (!text) return undefined
  const collapsed = text.replace(/\s+/g, ' ').trim().replace(/\.+$/, '').trim()
  if (!collapsed) return undefined
  if (collapsed.length <= ACTION_MAX_CHARS) return collapsed
  return `${collapsed.slice(0, ACTION_MAX_CHARS - 1).trimEnd()}…`
}

function needsYouConvId(item: HubWelcomeNeedsYouItem): string | undefined {
  if (item.conversationId) return item.conversationId
  if (item.target && item.target.kind === 'conversation' && 'conversationId' in item.target) {
    return item.target.conversationId
  }
  return undefined
}

function chatKey(spaceId: string, conversationId: string): string {
  return `${spaceId}\0${conversationId}`
}

function milestoneActionText(ms: HubWelcomeMissionMilestone): string | undefined {
  return cleanAction(ms.summary) ?? cleanAction(ms.error) ?? cleanAction(ms.title)
}

function missionPauseActionText(mission: HubWelcomeMission): string | undefined {
  if (mission.status !== 'interrupted' && mission.status !== 'paused') return undefined
  switch (mission.pauseReason) {
    case 'app-restart':
      return 'interrupted after restart'
    case 'child-failed':
      return 'paused after a milestone failed'
    case 'max-auto-turns':
      return 'paused for check-in'
    case 'user':
      return undefined
  }
  const custom = cleanAction(mission.pauseReason)
  if (custom) return custom
  return mission.status === 'interrupted' ? 'interrupted' : undefined
}

function entitySegment(entity: PulseEntity): HubPulseSegment {
  return entity.kind === 'space'
    ? { kind: 'space', spaceId: entity.spaceId, name: entity.name }
    : {
        kind: 'mission',
        missionId: entity.missionId,
        conversationId: entity.conversationId,
        title: entity.title
      }
}

function entityKey(entity: PulseEntity): string {
  return entity.kind === 'space' ? `space:${entity.spaceId}` : `mission:${entity.missionId}`
}

function entityLinks(entities: readonly PulseEntity[]): HubPulseSegment[] {
  const out: HubPulseSegment[] = []
  entities.forEach((entity, idx) => {
    if (idx > 0) {
      if (entities.length === 2) out.push({ kind: 'text', text: ' and ' })
      else if (idx === entities.length - 1) out.push({ kind: 'text', text: ', and ' })
      else out.push({ kind: 'text', text: ', ' })
    }
    out.push(entitySegment(entity))
  })
  return out
}

function segmentsToText(segments: readonly HubPulseSegment[]): string {
  return segments
    .map((seg) => (seg.kind === 'text' ? seg.text : seg.kind === 'space' ? seg.name : seg.title))
    .join('')
}

function plural(n: number, singular: string, pluralWord = `${singular}s`): string {
  return n === 1 ? `1 ${singular}` : `${n} ${pluralWord}`
}

export function buildHubWelcome(input: HubWelcomeInput): HubPulseWelcome {
  const byId = new Map(input.spaces.map((s) => [s.id, s]))
  const liveSpaces = input.spaces.filter((s) => s.live)
  const liveCount = liveSpaces.length

  const liveAgentConvIds = new Set<string>()
  let spaceRunningCount = 0
  for (const space of liveSpaces) {
    const agents = space.agents ?? []
    spaceRunningCount += agents.length
    for (const agent of agents) {
      if (agent.conversationId) liveAgentConvIds.add(agent.conversationId)
    }
  }

  // Track space+chat pairs already represented in `needsYou` so waiting Mission milestones
  // pointing at the same live child chat aren't double-counted.
  const needsYouChatKeys = new Set<string>()
  for (const item of input.needsYou) {
    const convId = needsYouConvId(item)
    if (item.spaceId && convId) {
      needsYouChatKeys.add(chatKey(item.spaceId, convId))
    }
  }

  const matchedMilestoneActionByChat = new Map<string, string>()
  const waitingMissionEntities: PulseEntity[] = []
  const runningMissionEntities: PulseEntity[] = []
  let extraMissionWaitingCount = 0
  let extraMissionRunningCount = 0
  let firstRunningMissionSpaceId: string | null = null
  let firstRunningMissionConvId: string | null = null

  for (const mission of input.missions ?? []) {
    if (mission.status === 'completed') continue

    const unmatchedWaitingMilestones: HubWelcomeMissionMilestone[] = []
    for (const ms of mission.milestones) {
      if (ms.status !== 'needs-you') continue
      const key = ms.spaceId && ms.childChatId ? chatKey(ms.spaceId, ms.childChatId) : null
      if (key && needsYouChatKeys.has(key)) {
        const ctx = milestoneActionText(ms)
        if (ctx && !matchedMilestoneActionByChat.has(key)) {
          matchedMilestoneActionByChat.set(key, ctx)
        }
        continue
      }
      unmatchedWaitingMilestones.push(ms)
    }

    if (unmatchedWaitingMilestones.length > 0) {
      extraMissionWaitingCount += unmatchedWaitingMilestones.length
      const earliest = [...unmatchedWaitingMilestones].sort(
        (a, b) =>
          (a.updatedAt ?? mission.updatedAt ?? mission.createdAt ?? 0) -
          (b.updatedAt ?? mission.updatedAt ?? mission.createdAt ?? 0)
      )[0]
      waitingMissionEntities.push({
        kind: 'mission',
        missionId: mission.id,
        conversationId: mission.conversationId,
        title: mission.title,
        createdAt: earliest.updatedAt ?? mission.updatedAt ?? mission.createdAt ?? 0,
        actionText: milestoneActionText(earliest),
        count: unmatchedWaitingMilestones.length
      })
    } else {
      const pauseAction = missionPauseActionText(mission)
      if (pauseAction) {
        extraMissionWaitingCount += 1
        waitingMissionEntities.push({
          kind: 'mission',
          missionId: mission.id,
          conversationId: mission.conversationId,
          title: mission.title,
          createdAt: mission.updatedAt ?? mission.createdAt ?? 0,
          actionText: pauseAction,
          count: 1
        })
      }
    }

    if (mission.status === 'active') {
      const uncountedRunning = mission.milestones.filter(
        (ms) =>
          ms.status === 'running' && (!ms.childChatId || !liveAgentConvIds.has(ms.childChatId))
      )
      if (uncountedRunning.length > 0) {
        extraMissionRunningCount += uncountedRunning.length
        runningMissionEntities.push({
          kind: 'mission',
          missionId: mission.id,
          conversationId: mission.conversationId,
          title: mission.title,
          createdAt: mission.updatedAt ?? mission.createdAt ?? 0,
          count: uncountedRunning.length
        })
        if (!firstRunningMissionSpaceId) {
          const withSpace = uncountedRunning.find((ms) => ms.spaceId && byId.has(ms.spaceId))
          if (withSpace?.spaceId) {
            firstRunningMissionSpaceId = withSpace.spaceId
            firstRunningMissionConvId = withSpace.childChatId ?? null
          }
        }
      }
    }
  }

  const waitingCount = input.needsYou.length + extraMissionWaitingCount
  const runningCount = spaceRunningCount + extraMissionRunningCount

  const firstRunningSpace = liveSpaces.find((s) => (s.agents?.length ?? 0) > 0) ?? null
  const firstActiveSpace =
    firstRunningSpace ??
    (firstRunningMissionSpaceId ? (byId.get(firstRunningMissionSpaceId) ?? null) : null) ??
    liveSpaces[0] ??
    null
  const firstActiveSpaceId = firstActiveSpace?.id ?? null
  const firstActiveConversationId =
    firstRunningSpace?.agents?.find((a) => a.conversationId)?.conversationId ??
    (firstRunningSpace ? null : firstRunningMissionConvId)

  if (waitingCount === 0 && runningCount === 0) {
    return {
      quiet: true,
      quietHeading: QUIET_HEADING,
      segments: [],
      summaryText: QUIET_HEADING,
      waitingCount: 0,
      runningCount: 0,
      liveCount,
      firstActiveSpaceId,
      firstActiveConversationId
    }
  }

  // Waiting spaces ordered oldest-first by their earliest unresolved item, retaining the earliest
  // item's contextual actionText (or the matching Mission milestone's context when deduplicated).
  const waitingSorted = [...input.needsYou].sort((a, b) => a.createdAt - b.createdAt)
  const waitingSpaceById = new Map<string, Extract<PulseEntity, { kind: 'space' }>>()
  for (const item of waitingSorted) {
    if (!item.spaceId) continue
    const space = byId.get(item.spaceId)
    if (!space) continue
    const convId = needsYouConvId(item)
    const fallbackMilestoneAction = convId
      ? matchedMilestoneActionByChat.get(chatKey(item.spaceId, convId))
      : undefined
    const actionText = cleanAction(item.actionText) ?? fallbackMilestoneAction
    const existing = waitingSpaceById.get(space.id)
    if (existing) {
      existing.count += 1
      if (!existing.actionText && actionText) existing.actionText = actionText
    } else {
      waitingSpaceById.set(space.id, {
        kind: 'space',
        spaceId: space.id,
        name: space.name,
        createdAt: item.createdAt,
        actionText,
        count: 1
      })
    }
  }

  const waitingEntities: PulseEntity[] = [
    ...waitingSpaceById.values(),
    ...waitingMissionEntities
  ].sort((a, b) => a.createdAt - b.createdAt)
  const waitingKeys = new Set(waitingEntities.map(entityKey))

  const runningSpaceEntities: PulseEntity[] = liveSpaces
    .filter((s) => (s.agents?.length ?? 0) > 0)
    .map((s) => ({
      kind: 'space',
      spaceId: s.id,
      name: s.name,
      createdAt: 0,
      count: s.agents?.length ?? 0
    }))
  const runningEntities: PulseEntity[] = [...runningSpaceEntities, ...runningMissionEntities]
  const otherRunningEntities = runningEntities.filter((e) => !waitingKeys.has(entityKey(e)))

  const segments: HubPulseSegment[] = []

  if (waitingCount > 0) {
    const shownWaiting = waitingEntities.slice(0, MAX_NAMED_ENTITIES)
    const hiddenWaiting = waitingEntities.length - shownWaiting.length
    const remainingSlots = Math.max(0, MAX_NAMED_ENTITIES - shownWaiting.length)
    const shownRunning = otherRunningEntities.slice(0, remainingSlots)
    const hasContextualActions =
      shownWaiting.length > 0 && shownWaiting.some((e) => Boolean(e.actionText))

    if (hasContextualActions) {
      if (shownWaiting.length === 1) {
        const entity = shownWaiting[0]
        segments.push(entitySegment(entity))
        segments.push({
          kind: 'text',
          text: entity.actionText
            ? ` needs you: ${entity.actionText}`
            : ` has ${plural(entity.count, 'thing')} waiting on you`
        })
        if (entity.count > 1) {
          segments.push({ kind: 'text', text: ` (+${entity.count - 1} more)` })
        }
      } else {
        shownWaiting.forEach((entity, idx) => {
          if (idx > 0) {
            if (hiddenWaiting === 0 && idx === shownWaiting.length - 1) {
              segments.push({ kind: 'text', text: ', and ' })
            } else {
              segments.push({ kind: 'text', text: ', ' })
            }
          }
          segments.push(entitySegment(entity))
          if (entity.actionText) {
            segments.push({ kind: 'text', text: ` — ${entity.actionText}` })
          } else {
            segments.push({ kind: 'text', text: ` has ${plural(entity.count, 'thing')} waiting` })
          }
        })
        if (hiddenWaiting > 0) {
          segments.push({ kind: 'text', text: `, and ${hiddenWaiting} more` })
        }
      }

      if (runningCount > 0 && shownRunning.length > 0) {
        segments.push({ kind: 'text', text: ', while ' })
        segments.push(...entityLinks(shownRunning))
        segments.push({
          kind: 'text',
          text: `${shownRunning.length === 1 ? ' is' : ' are'} still running.`
        })
      } else if (runningCount > 0) {
        segments.push({
          kind: 'text',
          text: `, with ${plural(runningCount, 'run')} still moving.`
        })
      } else {
        segments.push({ kind: 'text', text: '.' })
      }
    } else if (shownWaiting.length > 0 && runningCount > 0) {
      if (shownRunning.length > 0) {
        const prep = shownWaiting.length === 1 ? 'in' : 'across'
        segments.push({
          kind: 'text',
          text: `${plural(waitingCount, 'thing')} ${waitingCount === 1 ? 'needs' : 'need'} you ${prep} `
        })
        segments.push(...entityLinks(shownWaiting))
        segments.push({ kind: 'text', text: ', while ' })
        segments.push(...entityLinks(shownRunning))
        segments.push({
          kind: 'text',
          text: `${shownRunning.length === 1 ? ' is' : ' are'} still running.`
        })
      } else {
        const prep = shownWaiting.length === 1 ? 'in' : 'across'
        segments.push({
          kind: 'text',
          text: `${plural(waitingCount, 'thing')} ${waitingCount === 1 ? 'needs' : 'need'} you ${prep} `
        })
        segments.push(...entityLinks(shownWaiting))
        if (hiddenWaiting > 0) {
          segments.push({ kind: 'text', text: ` and ${hiddenWaiting} more` })
        }
        segments.push({
          kind: 'text',
          text: `, with ${plural(runningCount, 'run')} still moving.`
        })
      }
    } else if (shownWaiting.length > 0) {
      if (shownWaiting.length === 1) {
        segments.push(...entityLinks(shownWaiting))
        segments.push({
          kind: 'text',
          text: ` has ${plural(waitingCount, 'thing')} waiting on you.`
        })
      } else {
        segments.push({
          kind: 'text',
          text: `${plural(waitingCount, 'thing')} ${waitingCount === 1 ? 'needs' : 'need'} you across `
        })
        segments.push(...entityLinks(shownWaiting))
        if (hiddenWaiting > 0) {
          segments.push({ kind: 'text', text: ` and ${hiddenWaiting} more` })
        }
        segments.push({ kind: 'text', text: '.' })
      }
    } else if (shownRunning.length > 0) {
      segments.push({
        kind: 'text',
        text: `${plural(waitingCount, 'thing')} ${waitingCount === 1 ? 'needs' : 'need'} you, while `
      })
      segments.push(...entityLinks(shownRunning))
      segments.push({
        kind: 'text',
        text: `${shownRunning.length === 1 ? ' is' : ' are'} running.`
      })
    } else {
      const firstAction = waitingSorted.map((i) => cleanAction(i.actionText)).find(Boolean)
      if (firstAction && waitingCount === 1) {
        segments.push({ kind: 'text', text: `Needs you: ${firstAction}.` })
      } else {
        segments.push({
          kind: 'text',
          text: `${plural(waitingCount, 'thing')} ${waitingCount === 1 ? 'needs' : 'need'} you.`
        })
      }
    }
  } else {
    const shownRunning = runningEntities.slice(0, MAX_NAMED_ENTITIES)
    if (shownRunning.length === 1) {
      segments.push(...entityLinks(shownRunning))
      segments.push({
        kind: 'text',
        text: ` has ${plural(runningCount, 'run')} in progress.`
      })
    } else if (shownRunning.length > 1) {
      segments.push(...entityLinks(shownRunning))
      const hiddenRunning = runningEntities.length - shownRunning.length
      if (hiddenRunning > 0) {
        segments.push({ kind: 'text', text: ` and ${hiddenRunning} more` })
      }
      segments.push({
        kind: 'text',
        text: ` have ${plural(runningCount, 'run')} in progress.`
      })
    } else {
      segments.push({
        kind: 'text',
        text: `${plural(runningCount, 'run')} in progress.`
      })
    }
  }

  return {
    quiet: false,
    quietHeading: QUIET_HEADING,
    segments,
    summaryText: segmentsToText(segments),
    waitingCount,
    runningCount,
    liveCount,
    firstActiveSpaceId,
    firstActiveConversationId
  }
}

function tryMissionsStore(): ReturnType<typeof useMissionsStore> | null {
  if (!getActivePinia()) return null
  try {
    const store = useMissionsStore()
    store.ensureLoaded()
    return store
  } catch {
    // Missions store is unavailable in isolated unit tests without Pinia or window.api.
    return null
  }
}

/** The live Calm Pulse state for the Hub chat empty state and Pulse Pill. */
export function useHubWelcome(): ComputedRef<HubPulseWelcome> {
  const strip = useSpacesStrip()
  const needsYou = useNeedsYou()
  const missionsStore = tryMissionsStore()
  return computed(() =>
    buildHubWelcome({
      spaces: strip.spaces.value,
      needsYou: needsYou.value.map((item) => ({
        spaceId: item.spaceId,
        createdAt: item.createdAt,
        actionText: item.actionText,
        ...(item.target.kind === 'conversation'
          ? { conversationId: item.target.conversationId }
          : {})
      })),
      missions: missionsStore?.missions ?? []
    })
  )
}
