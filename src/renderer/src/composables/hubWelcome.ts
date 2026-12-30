// Calm Pulse empty state for the Hub chat: a single human-voice catch-up sentence with clickable
// space links when spaces are waiting or running, or a quiet prompt when everything is calm.
// `buildHubWelcome` is pure so copy and space selection can be unit-tested; `useHubWelcome` feeds
// it from live Hub stores.

import { computed, type ComputedRef } from 'vue'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

export type HubPulseSegment =
  { kind: 'text'; text: string } | { kind: 'space'; spaceId: string; name: string }

export interface HubWelcomeSpace {
  id: string
  name: string
  live: boolean
  agents?: readonly { name: string; step: string; conversationId?: string }[]
}

export interface HubWelcomeInput {
  /** Every registered space, most recently opened first. */
  spaces: readonly HubWelcomeSpace[]
  /** The Needs-you feed across live spaces (and squad asks). */
  needsYou: readonly { spaceId: string; createdAt: number }[]
}

export interface HubPulseWelcome {
  /** True when 0 waiting items and 0 running jobs across live spaces. */
  quiet: boolean
  /** Calm heading shown in the quiet state. */
  quietHeading: string
  /** Single human-voice catch-up sentence with clickable space links (empty when quiet). */
  segments: HubPulseSegment[]
  /** Plain-text rendering of the catch-up sentence (or quiet heading when quiet). */
  summaryText: string
  /** Total waiting items across live spaces and Familiars. */
  waitingCount: number
  /** Total running jobs across live spaces. */
  runningCount: number
  /** Number of live spaces. */
  liveCount: number
  /** First running live space id (used by the Pulse Pill when waiting === 0 && running > 0). */
  firstActiveSpaceId: string | null
  /** Active conversation id for `firstActiveSpaceId`, when known. */
  firstActiveConversationId: string | null
}

const MAX_NAMED_SPACES = 3
export const QUIET_HEADING = 'What would you like to work on?'

function spaceLinks(spaces: readonly HubWelcomeSpace[]): HubPulseSegment[] {
  const out: HubPulseSegment[] = []
  spaces.forEach((space, idx) => {
    if (idx > 0) {
      if (spaces.length === 2) out.push({ kind: 'text', text: ' and ' })
      else if (idx === spaces.length - 1) out.push({ kind: 'text', text: ', and ' })
      else out.push({ kind: 'text', text: ', ' })
    }
    out.push({ kind: 'space', spaceId: space.id, name: space.name })
  })
  return out
}

function segmentsToText(segments: readonly HubPulseSegment[]): string {
  return segments.map((seg) => (seg.kind === 'text' ? seg.text : seg.name)).join('')
}

function plural(n: number, singular: string, pluralWord = `${singular}s`): string {
  return n === 1 ? `1 ${singular}` : `${n} ${pluralWord}`
}

export function buildHubWelcome(input: HubWelcomeInput): HubPulseWelcome {
  const byId = new Map(input.spaces.map((s) => [s.id, s]))
  const liveSpaces = input.spaces.filter((s) => s.live)
  const liveCount = liveSpaces.length
  const waitingCount = input.needsYou.length
  const runningCount = liveSpaces.reduce((total, s) => total + (s.agents?.length ?? 0), 0)

  const firstRunningSpace = liveSpaces.find((s) => (s.agents?.length ?? 0) > 0) ?? null
  const firstActiveSpace = firstRunningSpace ?? liveSpaces[0] ?? null
  const firstActiveSpaceId = firstActiveSpace?.id ?? null
  const firstActiveConversationId =
    firstRunningSpace?.agents?.find((a) => a.conversationId)?.conversationId ?? null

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

  // Waiting spaces ordered oldest-first by their earliest unresolved item.
  const waitingSorted = [...input.needsYou].sort((a, b) => a.createdAt - b.createdAt)
  const waitingSpaces: HubWelcomeSpace[] = []
  const waitingIds = new Set<string>()
  for (const item of waitingSorted) {
    if (!item.spaceId || waitingIds.has(item.spaceId)) continue
    const space = byId.get(item.spaceId)
    if (!space) continue
    waitingIds.add(space.id)
    waitingSpaces.push(space)
  }

  const runningSpaces = liveSpaces.filter((s) => (s.agents?.length ?? 0) > 0)
  const otherRunningSpaces = runningSpaces.filter((s) => !waitingIds.has(s.id))

  const segments: HubPulseSegment[] = []

  if (waitingCount > 0) {
    const shownWaiting = waitingSpaces.slice(0, MAX_NAMED_SPACES)
    const remainingSlots = Math.max(0, MAX_NAMED_SPACES - shownWaiting.length)
    const shownRunning = otherRunningSpaces.slice(0, remainingSlots)

    if (shownWaiting.length > 0 && runningCount > 0) {
      if (shownRunning.length > 0) {
        const prep = shownWaiting.length === 1 ? 'in' : 'across'
        segments.push({
          kind: 'text',
          text: `${plural(waitingCount, 'thing')} ${waitingCount === 1 ? 'needs' : 'need'} you ${prep} `
        })
        segments.push(...spaceLinks(shownWaiting))
        segments.push({ kind: 'text', text: ', while ' })
        segments.push(...spaceLinks(shownRunning))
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
        segments.push(...spaceLinks(shownWaiting))
        const hiddenWaiting = waitingSpaces.length - shownWaiting.length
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
        segments.push(...spaceLinks(shownWaiting))
        segments.push({
          kind: 'text',
          text: ` has ${plural(waitingCount, 'thing')} waiting on you.`
        })
      } else {
        segments.push({
          kind: 'text',
          text: `${plural(waitingCount, 'thing')} ${waitingCount === 1 ? 'needs' : 'need'} you across `
        })
        segments.push(...spaceLinks(shownWaiting))
        const hiddenWaiting = waitingSpaces.length - shownWaiting.length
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
      segments.push(...spaceLinks(shownRunning))
      segments.push({
        kind: 'text',
        text: `${shownRunning.length === 1 ? ' is' : ' are'} running.`
      })
    } else {
      segments.push({
        kind: 'text',
        text: `${plural(waitingCount, 'thing')} ${waitingCount === 1 ? 'needs' : 'need'} you.`
      })
    }
  } else {
    const shownRunning = runningSpaces.slice(0, MAX_NAMED_SPACES)
    if (shownRunning.length === 1) {
      segments.push(...spaceLinks(shownRunning))
      segments.push({
        kind: 'text',
        text: ` has ${plural(runningCount, 'run')} in progress.`
      })
    } else if (shownRunning.length > 1) {
      segments.push(...spaceLinks(shownRunning))
      const hiddenRunning = runningSpaces.length - shownRunning.length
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

/** The live Calm Pulse state for the Hub chat empty state and Pulse Pill. */
export function useHubWelcome(): ComputedRef<HubPulseWelcome> {
  const strip = useSpacesStrip()
  const needsYou = useNeedsYou()
  return computed(() =>
    buildHubWelcome({
      spaces: strip.spaces.value,
      needsYou: needsYou.value
    })
  )
}
