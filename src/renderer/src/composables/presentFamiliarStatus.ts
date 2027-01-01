// Single source of truth for Familiar status copy, tone, avatar expression, and ops banners across
// the Left Strip rows, folded tiles, hover peeks, side chat header, and the Brief ops popover.

import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import type {
  SquadFamiliarState,
  SquadFamiliarStatus,
  SquadSummary
} from '@shared/familiar/squadThread'
import { describeSlot } from '@shared/familiar/wallClock'

export type FamiliarStatusTone = 'warning' | 'primary' | 'muted' | 'neutral'

export interface PresentFamiliarStatusInput {
  /** Store status from `squadStatus.statusFor(id)`, or a bare state string. */
  status?: SquadFamiliarStatus | SquadFamiliarState | null
  /** Explicit expression override when already computed. */
  expression?: FamiliarExpression
  /** Explicit open ask count; defaults to `status.asks.length` when a status object is passed. */
  asksCount?: number
  /** Per-Familiar pause flag; defaults to `status.paused`. */
  paused?: boolean
  /** Global pause flag (all Familiars paused); defaults to `status.squadPaused`. */
  allPaused?: boolean
  /** Fallback status note when idle or when a running job has no title. */
  lastNote?: string | null
  /** Active job title override; defaults to `status.job?.title`. */
  activeJobTitle?: string | null
  /** Explicit wait reason override; defaults to `status.waitReason`. */
  waitReason?: string | null
  /** Whether this Familiar is switched on (defaults to `true`). */
  on?: boolean
  /** Transient happy state right after a job finishes. */
  done?: boolean
}

export interface PresentedFamiliarBanner {
  icon: string
  text: string
}

export interface PresentedFamiliarStatus {
  label: string
  tone: FamiliarStatusTone
  expression: FamiliarExpression
  hasAsks: boolean
  paused: boolean
  badgeLabel: string
  badgeColor: 'warning' | 'success' | 'neutral'
  banner: PresentedFamiliarBanner | null
}

export interface FamiliarsOpsBanner {
  icon: string
  text: string
  warning: boolean
  raise?: boolean
  parked?: boolean
}

export function presentFamiliarStatus(input: PresentFamiliarStatusInput): PresentedFamiliarStatus {
  const statusObj = typeof input.status === 'object' && input.status !== null ? input.status : null
  const activeJobTitle =
    (input.activeJobTitle !== undefined ? input.activeJobTitle : statusObj?.job?.title)?.trim() ||
    null
  const rawState: SquadFamiliarState =
    input.on === false
      ? 'off'
      : typeof input.status === 'string'
        ? input.status
        : (statusObj?.state ?? (activeJobTitle ? 'working' : 'idle'))

  const asksCount = input.asksCount ?? statusObj?.asks?.length ?? 0
  const isSelfPaused =
    input.paused ?? statusObj?.paused ?? (rawState === 'paused' && !input.allPaused)
  const isAllPaused = input.allPaused ?? statusObj?.squadPaused ?? false
  const paused = isSelfPaused || isAllPaused || rawState === 'paused'
  const waitReason =
    (input.waitReason !== undefined ? input.waitReason : statusObj?.waitReason)?.trim() || null
  const lastNote = input.lastNote?.trim() || null
  const nextUpCount = statusObj?.tally?.nextUp ?? 0
  const done = Boolean(input.done)
  const hasAsks = asksCount > 0 || rawState === 'needs-you'

  const banner: PresentedFamiliarBanner | null =
    rawState === 'off'
      ? { icon: 'i-tabler-power', text: 'Switched off: takes no new work.' }
      : isSelfPaused
        ? { icon: 'i-tabler-player-pause', text: 'Paused: nothing new starts.' }
        : isAllPaused
          ? { icon: 'i-tabler-player-pause', text: 'All Familiars are paused.' }
          : waitReason
            ? { icon: 'i-tabler-clock', text: waitReason }
            : null

  if (rawState === 'off') {
    return {
      label: 'Switched off',
      tone: 'muted',
      expression: input.expression ?? 'asleep',
      hasAsks: false,
      paused: false,
      badgeLabel: 'Switched off',
      badgeColor: 'neutral',
      banner
    }
  }

  if (hasAsks) {
    return {
      label: asksCount > 0 ? `Needs you (${asksCount})` : 'Needs you',
      tone: 'warning',
      expression: input.expression ?? 'needs',
      hasAsks: true,
      paused,
      badgeLabel: 'Needs you',
      badgeColor: 'warning',
      banner
    }
  }

  if (done && rawState !== 'working') {
    return {
      label: 'Just finished',
      tone: 'primary',
      expression: input.expression ?? 'done',
      hasAsks: false,
      paused,
      badgeLabel: 'Just finished',
      badgeColor: 'success',
      banner
    }
  }

  if (rawState === 'working') {
    return {
      label: activeJobTitle ?? lastNote ?? 'Working',
      tone: 'primary',
      expression: input.expression ?? 'working',
      hasAsks: false,
      paused,
      badgeLabel: 'Working',
      badgeColor: 'success',
      banner
    }
  }

  if (paused) {
    return {
      label: isAllPaused && !isSelfPaused ? 'All paused' : 'Paused',
      tone: 'muted',
      expression: input.expression ?? 'asleep',
      hasAsks: false,
      paused: true,
      badgeLabel: 'Paused',
      badgeColor: 'neutral',
      banner
    }
  }

  if (rawState === 'waiting') {
    return {
      label: waitReason ?? 'Waiting',
      tone: 'muted',
      expression: input.expression ?? 'asleep',
      hasAsks: false,
      paused: false,
      badgeLabel: 'Waiting',
      badgeColor: 'neutral',
      banner
    }
  }

  const idleLabel = lastNote ?? (nextUpCount > 0 ? `Idle · ${nextUpCount} next up` : 'Idle')
  return {
    label: idleLabel,
    tone: 'neutral',
    expression: input.expression ?? 'idle',
    hasAsks: false,
    paused: false,
    badgeLabel: 'Idle',
    badgeColor: 'neutral',
    banner
  }
}

export function familiarToneTextClass(tone: FamiliarStatusTone): string {
  switch (tone) {
    case 'warning':
      return 'text-warning'
    case 'primary':
      return 'text-primary'
    case 'muted':
      return 'text-dimmed'
    default:
      return 'text-muted'
  }
}

function defaultClock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function plural(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`
}

/** The single highest-priority ops banner for the Familiars Brief popover. */
export function presentFamiliarsOpsBanner(
  summary: SquadSummary | null | undefined,
  helpers: {
    nameOf: (id: string) => string
    brandName: (brand: string) => string
    formatClock?: (at: number) => string
  }
): FamiliarsOpsBanner | null {
  if (!summary) return null
  const clock = helpers.formatClock ?? defaultClock
  if (summary.paused) {
    return {
      icon: 'i-tabler-player-pause',
      text: `Paused since ${clock(summary.paused.since)}`,
      warning: true,
      parked: true
    }
  }
  if (summary.allowance.holding > 0) {
    const day = new Date(summary.allowance.resetsAt).toLocaleDateString(undefined, {
      weekday: 'long'
    })
    return {
      icon: 'i-tabler-wallet',
      text: `Allowance spent · ${plural(summary.allowance.holding, 'job')} waiting · resets ${day}`,
      warning: true,
      raise: true
    }
  }
  const quota = summary.quota
  if (quota?.waiting.length) {
    const who = quota.waiting.map(helpers.nameOf).join(' and ')
    const resets = quota.resetsAt ? ` (resets ${describeSlot(quota.resetsAt)})` : ''
    return {
      icon: 'i-tabler-hourglass',
      text: `${who} waiting for the ${helpers.brandName(quota.brand)} ${quota.label}${resets}`,
      warning: false
    }
  }
  return null
}
