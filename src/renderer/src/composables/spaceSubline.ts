// Pure contextual sub-line selector for live spaces in the Hub left strip.
// Kept free of Vue/store imports so node-environment tests can import it directly.

export type SpaceSublineTone = 'warning' | 'muted' | 'success'

export interface SpaceContextualSubline {
  text: string
  tone: SpaceSublineTone
  textClass: 'text-warning' | 'text-muted' | 'text-success'
}

export interface SpaceSublineInput {
  attention: readonly { label: string }[]
  agents: readonly { name: string; step: string }[]
  readyToReview?: boolean
}

const GENERIC_WAITING = /^waiting$/i
const GENERIC_WORKING = /^working$/i

/**
 * Derive the single contextual sub-line rendered beneath a live space in the Hub left strip:
 * 1. Waiting action text (`text-warning`) — preferring richer contextual labels over bare "Waiting"
 * 2. Running job/agent title (`text-muted`) — active agent title (+ step when informative)
 * 3. Completed/unread reviewable run (`text-success`, "Ready to review")
 * 4. `null` when idle (no "Live", "Idle", or "Nothing running" filler).
 */
export function spaceContextualSubline(space: SpaceSublineInput): SpaceContextualSubline | null {
  if (space.attention.length > 0) {
    const rich = space.attention.find((item) => {
      const trimmed = item.label.trim()
      return trimmed.length > 0 && !GENERIC_WAITING.test(trimmed)
    })
    const fallback = space.attention.find((item) => item.label.trim().length > 0)
    const text = (rich ?? fallback)?.label.trim() || 'Waiting'
    return { text, tone: 'warning', textClass: 'text-warning' }
  }

  if (space.agents.length > 0) {
    const agent = space.agents[0]
    const name = agent.name.trim()
    const step = agent.step.trim()
    const informativeStep = step.length > 0 && !GENERIC_WORKING.test(step) && step !== name
    const text = name ? (informativeStep ? `${name} · ${step}` : name) : step
    if (text) return { text, tone: 'muted', textClass: 'text-muted' }
  }

  if (space.readyToReview) {
    return { text: 'Ready to review', tone: 'success', textClass: 'text-success' }
  }

  return null
}
