// composables/useSquadCard.ts — a board card's squad chip (spec-familiar-squad
// U4): "Pip · next up" with the routing reason as its tooltip, "Routing…",
// or "Asked you: Orin or Pip". It reuses KanbanCard's Familiar assignee chip.

import { computed, unref, type ComputedRef, type Ref } from 'vue'
import type { FamiliarLook } from '@renderer/components/panels/familiar/avatar/expression'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import type { JobState, SquadCardView, SquadFamiliarRef } from '@shared/familiar/squad'
import type { SquadFamiliarState } from '@shared/familiar/squadThread'
import { useSquadBoardStore } from '../stores/squadBoard'

export interface SquadChip {
  label: string
  color: 'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info'
  /** Shown when no Familiar holds the card yet. */
  icon?: string
  spin?: boolean
  tooltip?: string
  familiar?: SquadFamiliarRef
  look?: FamiliarLook
  expression: FamiliarExpression
  /** A route ask waiting on you: its id and the two it offers. */
  ask?: { id: string; options: [SquadFamiliarRef, SquadFamiliarRef] }
}

const looks = new Map<string, FamiliarLook>()

/** A Familiar's face for its state: its strip tile and its Squad box line (U6). */
export function squadExpression(state: SquadFamiliarState, done = false): FamiliarExpression {
  if (state === 'needs-you') return 'needs'
  if (done) return 'done'
  if (state === 'working') return 'working'
  return state === 'waiting' || state === 'paused' || state === 'off' ? 'asleep' : 'idle'
}

/**
 * The avatar look a Familiar file names. The squad's tone is soft (R29) unless
 * the file names another (U20).
 * One object per look: the avatar rebuilds its SVG on a new one, and a rebuild
 * under the pointer between pointerdown and pointerup eats the click.
 */
export function squadLook(f: SquadFamiliarRef): FamiliarLook {
  const eye = f.avatar.accent ?? 'ink'
  const tone = f.avatar.tone ?? 'soft'
  const key = `${f.avatar.species}:${f.avatar.color}:${eye}:${tone}`
  let look = looks.get(key)
  if (!look) {
    const fresh: FamiliarLook = {
      species: f.avatar.species,
      color: f.avatar.color,
      eye,
      tone
    }
    look = Object.freeze(fresh)
    looks.set(key, look)
  }
  return look
}

const JOB_CHIP: Record<
  JobState,
  { label: string; color: SquadChip['color']; expression: FamiliarExpression }
> = {
  queued: { label: 'next up', color: 'neutral', expression: 'idle' },
  running: { label: 'running', color: 'success', expression: 'working' },
  parked: { label: 'parked', color: 'warning', expression: 'asleep' },
  stuck: { label: 'stuck', color: 'error', expression: 'failed' },
  'in-review': { label: 'in review', color: 'info', expression: 'done' },
  done: { label: 'done', color: 'neutral', expression: 'done' },
  'taken-over': { label: 'yours now', color: 'neutral', expression: 'idle' },
  cancelled: { label: 'cleared', color: 'neutral', expression: 'idle' }
}

const PR_NUMBER = /\/pull\/(\d+)/

const lines = (...parts: (string | undefined)[]): string | undefined =>
  parts.filter(Boolean).join('\n') || undefined

export function squadChip(view: SquadCardView | undefined): SquadChip | null {
  if (!view) return null
  const route = view.route
  const f = view.familiar

  if (route?.state === 'waiting') {
    return {
      label: 'Waiting on its dependencies',
      color: 'neutral',
      icon: 'i-tabler-hourglass',
      tooltip: route.reason,
      expression: 'idle'
    }
  }
  if (route?.state === 'routing') {
    return {
      label: 'Routing…',
      color: 'neutral',
      icon: 'i-tabler-loader-2',
      spin: true,
      expression: 'idle'
    }
  }
  if (route?.state === 'asked' && view.options && route.askId) {
    const [a, b] = view.options
    return {
      label: `Asked you: ${a.name} or ${b.name}`,
      color: 'warning',
      icon: 'i-tabler-layout-board-split',
      tooltip: lines(route.reason, 'Pick one here, or drag the card onto a Familiar.'),
      expression: 'needs',
      ask: { id: route.askId, options: view.options }
    }
  }
  if (route?.state === 'unrouted') {
    return {
      label: 'Not routed',
      color: 'neutral',
      icon: 'i-tabler-help-circle',
      tooltip: route.reason,
      expression: 'idle'
    }
  }
  if (!f) return null

  const job = view.job
  // Taken over (U14): the card is yours now, checked out to the chat.
  if (job?.state === 'taken-over') return null
  const meta = JOB_CHIP[job?.state ?? 'queued']
  let label = meta.label
  const pr = job?.prUrl ? PR_NUMBER.exec(job.prUrl)?.[1] : undefined
  if (job?.state === 'in-review' && pr) label = `PR #${pr}, waiting for your merge`
  // Finished with no PR (R27 gap): the card sits in In Review until you check it.
  const noPr = job?.state === 'done' && !job.prUrl
  if (noPr) label = 'finished, no PR'
  return {
    label: `${f.name} · ${label}`,
    color: noPr ? 'info' : meta.color,
    tooltip: noPr
      ? `No pull request. Its work is on ${job.branch}: check it, then move the card to Done.`
      : lines(route?.reason, job?.waitReason),
    familiar: f,
    look: squadLook(f),
    expression: meta.expression
  }
}

export function useSquadCard(taskId: Ref<string> | string): ComputedRef<SquadChip | null> {
  const store = useSquadBoardStore()
  store.ensureLoaded()
  return computed(() => squadChip(store.viewFor(unref(taskId))))
}
