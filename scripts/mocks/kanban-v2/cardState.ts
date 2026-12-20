// The one state a quiet card shows: the most pressing thing about it, or nothing.
// Colour only when it needs you; work in motion stays neutral.
import type { MockCard } from './fixtures'

export interface CardState {
  icon: string
  cls: string
  spin?: boolean
  /** Plain sentence for the tooltip and the side panel. */
  text: string
}

export function cardState(card: MockCard): CardState | null {
  const live = card.live
  if (live?.kind === 'ask')
    return {
      icon: 'i-tabler-help-circle',
      cls: 'text-warning',
      text: `${live.text} Pick Vivi, Cid or yourself.`
    }
  if (card.needs?.includes('failed'))
    return {
      icon: 'i-tabler-circle-x',
      cls: 'text-error',
      text: card.track?.now ?? 'Checks failed'
    }
  if (card.blocked)
    return {
      icon: 'i-tabler-alert-octagon',
      cls: 'text-error',
      text: `Blocked: ${card.blocked}`
    }
  if (card.needs?.includes('review'))
    return {
      icon: 'i-tabler-eye',
      cls: 'text-warning',
      text: live?.kind === 'familiar' ? live.text : 'Waiting on your review'
    }
  if (card.track?.steps.checks === 'active')
    return {
      icon: 'i-tabler-loader-2',
      cls: 'text-dimmed',
      spin: true,
      text: live?.kind === 'familiar' ? `${live.text}. ${card.track.now}` : card.track.now
    }
  if (card.track && card.status === 'in-review')
    return { icon: 'i-tabler-git-pull-request', cls: 'text-dimmed', text: card.track.now }
  return null
}
