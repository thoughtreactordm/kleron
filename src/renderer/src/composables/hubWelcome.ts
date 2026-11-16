// The Hub chat's empty state (WS35-26, spec-hub H37): a greeting tied to the
// moment and starters that each lead into a Hub tool. The starters ask
// questions; they never repeat the Spaces column or the inbox as navigation.
// `buildHubWelcome` is pure so the copy can be tested; `useHubWelcome` feeds it.

import { computed, type ComputedRef } from 'vue'
import { useNow } from '@vueuse/core'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'

export interface HubStarter {
  id: string
  label: string
  icon: string
  /** What the starter puts in the composer. */
  prompt: string
}

export interface HubWelcome {
  title: string
  description: string
  starters: HubStarter[]
}

export interface HubWelcomeInput {
  now: Date
  /** No experience mode yet (WS24-5): projects stay locked until one is picked. */
  modeUnset: boolean
  /** Every registered space, most recently opened first. */
  spaces: { id: string; name: string; live: boolean }[]
  /** The Needs-you feed across live spaces. */
  needsYou: { spaceId: string; createdAt: number }[]
  /** The spaces a relaunch brought back (H26). */
  restoredIds: string[]
}

const MAX_STARTERS = 4

function greetingFor(now: Date): string {
  const h = now.getHours()
  if (h >= 5 && h < 12) return 'Good morning'
  if (h >= 12 && h < 17) return 'Good afternoon'
  if (h >= 17 && h < 22) return 'Good evening'
  return 'Working late'
}

function restoredLine(names: string[]): string | null {
  if (names.length === 0) return null
  if (names.length === 1) return `${names[0]} is back where you left it.`
  if (names.length === 2) return `${names[0]} and ${names[1]} are back where you left them.`
  return `${names.length} spaces are back where you left them.`
}

function needsYouLine(count: number, onlySpace: string | null): string | null {
  if (count === 0) return null
  const what = count === 1 ? '1 thing needs you' : `${count} things need you`
  return onlySpace ? `${what} in ${onlySpace}.` : `${what}.`
}

/** Starters for when every space is quiet, rotated by the hour. */
const QUIET_POOL: Omit<HubStarter, 'id'>[] = [
  {
    label: 'What should I pick up next?',
    icon: 'i-lucide-compass',
    prompt:
      "Across my spaces' boards, what should I pick up next? Weigh priority and what's already in progress, and suggest two or three cards."
  },
  {
    label: "What's gone stale?",
    icon: 'i-lucide-hourglass',
    prompt:
      "Which cards across my spaces haven't moved in a while? Read the boards and list the ones worth closing, splitting or nudging."
  },
  {
    label: "What's waiting for review?",
    icon: 'i-lucide-git-pull-request',
    prompt:
      "What's sitting in review across my spaces? Read each board and list the cards in review, oldest first."
  }
]

const MODE_STARTERS: HubStarter[] = [
  {
    id: 'choose-mode',
    label: 'Help me choose a mode',
    icon: 'i-lucide-sparkles',
    prompt:
      'Help me choose an experience mode. Explain Lite, Nimble and Advanced in a few lines each, then ask me a couple of questions about how I work and recommend one.'
  },
  {
    id: 'what-can-kleron-do',
    label: 'What can Kleron do?',
    icon: 'i-lucide-circle-help',
    prompt:
      'Give me a short tour of what Kleron can do: spaces, the chat and agents, the board and the wiki. Keep it brief and ask what I want to try first.'
  }
]

const FIRST_PROJECT_STARTERS: HubStarter[] = [
  {
    id: 'first-project',
    label: 'Set up my first project',
    icon: 'i-lucide-folder-plus',
    prompt:
      "Help me set up my first project. Ask what I'm building and where it should live, then create it with kleron_create_project."
  },
  {
    id: 'plan-project',
    label: 'Plan a project',
    icon: 'i-lucide-map',
    prompt:
      'Help me plan a new project. Ask me about the idea, then propose a structure and a first set of milestones.'
  },
  {
    id: 'brainstorm',
    label: 'Brainstorm ideas',
    icon: 'i-lucide-lightbulb',
    prompt:
      'Brainstorm some app or project ideas with me. Start by asking what I’m interested in building.'
  }
]

export function buildHubWelcome(input: HubWelcomeInput): HubWelcome {
  const title = greetingFor(input.now)

  if (input.modeUnset) {
    return {
      title,
      description:
        'Pick an experience mode to open projects. Not sure which suits you? Ask me below.',
      starters: MODE_STARTERS
    }
  }

  if (input.spaces.length === 0) {
    return {
      title,
      description: 'No projects yet. Start your first one here, or think an idea through first.',
      starters: FIRST_PROJECT_STARTERS
    }
  }

  const byId = new Map(input.spaces.map((s) => [s.id, s]))
  // The feed only covers live spaces; drop anything the registry no longer knows.
  const pending = input.needsYou.filter((n) => byId.has(n.spaceId))
  const pendingSpaces = [...new Set(pending.map((n) => n.spaceId))]
  const restored = input.restoredIds.flatMap((id) => byId.get(id)?.name ?? [])

  const lines = [
    restoredLine(restored),
    needsYouLine(
      pending.length,
      pendingSpaces.length === 1 ? (byId.get(pendingSpaces[0])?.name ?? null) : null
    )
  ].filter((l): l is string => l !== null)
  const description = lines.length > 0 ? lines.join(' ') : "Everything's quiet."

  const starters: HubStarter[] = []

  // The space whose oldest item has waited longest.
  const blocked = pending.reduce<{ spaceId: string; createdAt: number } | null>(
    (oldest, n) => (!oldest || n.createdAt < oldest.createdAt ? n : oldest),
    null
  )
  const blockedSpace = blocked ? byId.get(blocked.spaceId)! : null
  if (blockedSpace) {
    starters.push({
      id: 'blocking',
      label: `What's blocking ${blockedSpace.name}?`,
      icon: 'i-lucide-circle-alert',
      prompt: `What's blocking ${blockedSpace.name}? Check its status with kleron_spaces_list and read its board, then tell me what's waiting on me and what's stuck.`
    })
  }

  // Most recent space, preferring one the blocking starter didn't already name.
  const recent = input.spaces.find((s) => s.id !== blockedSpace?.id) ?? input.spaces[0]
  starters.push({
    id: 'catch-up',
    label: `Catch me up on ${recent.name}`,
    icon: 'i-lucide-history',
    prompt: `Catch me up on ${recent.name}. Use kleron_spaces_list for its status, then read its board and wiki, and summarise where things stand and what changed recently.`
  })

  if (input.spaces.length > 1) {
    starters.push({
      id: 'every-board',
      label: 'Summarise every board',
      icon: 'i-lucide-layout-list',
      prompt:
        "Summarise every board. For each space in kleron_spaces_list, read its board and tell me what's in progress, what's in review and what's stuck."
    })
  }

  const target = input.spaces.find((s) => s.live) ?? input.spaces[0]
  starters.push({
    id: 'dispatch',
    label: `Send a task to ${target.name}`,
    icon: 'i-lucide-send',
    prompt: `I want to send a task to ${target.name}. Ask me what it should do, then dispatch it there with kleron_space_dispatch.`
  })

  // Quiet: fill the rest from the pool, rotating by the hour.
  if (!blockedSpace) {
    const start = Math.floor(input.now.getTime() / 3_600_000) % QUIET_POOL.length
    for (let i = 0; i < QUIET_POOL.length && starters.length < MAX_STARTERS; i++) {
      const s = QUIET_POOL[(start + i) % QUIET_POOL.length]
      starters.push({ id: `quiet-${(start + i) % QUIET_POOL.length}`, ...s })
    }
  }

  return { title, description, starters: starters.slice(0, MAX_STARTERS) }
}

/** The live empty state for the Hub chat. */
export function useHubWelcome(): ComputedRef<HubWelcome> {
  const appStore = useAppStore()
  const settingsStore = useSettingsStore()
  const strip = useSpacesStrip()
  const needsYou = useNeedsYou()
  const now = useNow({ interval: 60_000 })
  return computed(() =>
    buildHubWelcome({
      now: now.value,
      modeUnset: settingsStore.mode === 'unset',
      spaces: strip.spaces.value,
      needsYou: needsYou.value,
      restoredIds: appStore.restoredSpaceIds
    })
  )
}
