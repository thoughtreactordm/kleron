/**
 * Which face Familiar's avatar shows (spec-familiar-avatar): derived from
 * data, never set by hand. Overall the precedence is needs you > failed >
 * working > idle > asleep; a message in the feed wears the face of what it
 * says. Short reactions (approved, failed, new ask) override for 1.8 s.
 */
import { computed, onBeforeUnmount, ref, watch, type ComputedRef } from 'vue'
import type { FamiliarAvatar, FamiliarFeedCard, Run } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { needsYou } from '../familiarVoice'
import { unreadFeedCards } from '../familiarFeed'
import type { FamiliarExpression } from './kit'

/** The look an avatar wears (the shared `FamiliarAvatar`, named clear of the component). */
export type FamiliarLook = FamiliarAvatar

/** How long a reaction overrides the derived face. */
const REACTION_MS = 1800

/** The face a feed message wears: what it says, not what Familiar is doing overall. */
export function cardExpression(card: FamiliarFeedCard): FamiliarExpression {
  if (needsYou(card)) return 'needs'
  if (card.kind === 'proposal') return card.proposal?.status === 'applied' ? 'done' : 'idle'
  const chain = card.chain?.chain
  if (chain) {
    if (chain.status === 'landed') return 'done'
    if (chain.status === 'running' || chain.status === 'landing') {
      return chain.pausedAt ? 'idle' : 'working'
    }
    return 'idle'
  }
  const run = card.run
  if (!run || card.kind === 'digest') return 'idle'
  if (run.recovery?.resolution === 'resumed') return 'working'
  switch (run.state) {
    case 'queued':
    case 'running':
    case 'waiting-approval':
      return 'working'
    case 'done':
      return 'done'
    case 'failed':
      return 'failed'
    default:
      return 'idle'
  }
}

/**
 * The face on a card's assignee chip: its newest run's state. An interrupted run
 * waits on you to resume or discard it, so it asks like a parked one.
 */
export function runExpression(run: Run | undefined): FamiliarExpression {
  switch (run?.state) {
    case 'queued':
    case 'running':
      return 'working'
    case 'waiting-approval':
    case 'parked':
    case 'interrupted':
      return 'needs'
    case 'done':
      return 'done'
    case 'failed':
      return 'failed'
    default:
      return 'idle'
  }
}

/** Familiar's face right now, for the panel header and the typing line. */
export function useFamiliarExpression(): ComputedRef<FamiliarExpression> {
  const familiar = useFamiliarStore()
  const reaction = ref<FamiliarExpression | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined

  const derived = computed((): FamiliarExpression => {
    if (!familiar.running) return 'asleep'
    if (familiar.cards.some(needsYou)) return 'needs'
    // Only a failure the feed shows as unread: a folded run is never seen, so never read.
    if (unreadFeedCards(familiar.cards).some((c) => c.run?.state === 'failed')) return 'failed'
    if (familiar.runs.some((r) => r.state === 'running')) return 'working'
    return 'idle'
  })

  function react(expression: FamiliarExpression): void {
    clearTimeout(timer)
    reaction.value = expression
    timer = setTimeout(() => (reaction.value = null), REACTION_MS)
  }

  // A run landing or failing, or a new ask, gets a moment's reaction.
  const states = computed(() => new Map(familiar.runs.map((r) => [r.id, r.state])))
  watch(states, (now, before) => {
    for (const [id, state] of now) {
      const was = before.get(id)
      if (was === state || was == null) continue
      if (state === 'done') return react('done')
      if (state === 'failed') return react('failed')
    }
  })
  const asks = computed(() => familiar.cards.filter(needsYou).length)
  watch(asks, (now, before) => {
    if (now > before) react('needs')
  })

  onBeforeUnmount(() => clearTimeout(timer))
  return computed(() => reaction.value ?? derived.value)
}
