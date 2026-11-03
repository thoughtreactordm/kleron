// JS leave transition for a keyed card list (`<TransitionGroup :css="false">`).
// Delete tints red, then collapses; a move or an intent-less leave (filter,
// external refresh) fades and collapses. No enter or FLIP move — the animated
// element must not carry a CSS transform transition, or Vue's TransitionGroup
// will FLIP on reorder.
//
// A virtualized list should not use this: recycled row nodes are not the cards
// that left. Board columns are the caller.

import { useKanbanStore, type KanbanCardExitIntent } from '@renderer/stores/kanban'

/** Height/opacity collapse, after the delete tint has held. */
export const CARD_EXIT_COLLAPSE_MS = 180
/** Red tint hold before a delete starts collapsing. */
export const CARD_EXIT_DELETE_HOLD_MS = 120
/** Stagger only when more leaves share one flush than this. */
export const CARD_EXIT_STAGGER_AFTER = 8
/** delay + per-card duration stays within this window. */
export const CARD_EXIT_BUDGET_MS = 400
/** Start offset per index, clamped by the budget. */
export const CARD_EXIT_STAGGER_STEP_MS = 30

/** Nuxt UI semantic utilities — kept as whole class names so Tailwind emits them. */
const DELETE_TINT_CLASSES = ['rounded-lg', 'ring-1', 'ring-error', 'bg-error/10'] as const

export function cardExitDuration(intent: KanbanCardExitIntent): number {
  return intent === 'delete'
    ? CARD_EXIT_DELETE_HOLD_MS + CARD_EXIT_COLLAPSE_MS
    : CARD_EXIT_COLLAPSE_MS
}

/**
 * Delay before leave `index` (0-based) starts.
 * `delay = min(i * step, budget - duration)` when `total` exceeds the stagger
 * threshold; otherwise every leave starts together.
 */
export function cardExitStaggerDelay(index: number, total: number, duration: number): number {
  if (total <= CARD_EXIT_STAGGER_AFTER) return 0
  const cap = Math.max(0, CARD_EXIT_BUDGET_MS - duration)
  return Math.min(index * CARD_EXIT_STAGGER_STEP_MS, cap)
}

interface PendingLeave {
  el: HTMLElement
  done: () => void
  intent: KanbanCardExitIntent
  clear: () => void
  cancelled: boolean
}

interface RunningLeave {
  cancel: () => void
}

/** Leaves from every column in one Vue flush share a batch, then the counter resets. */
let pending: PendingLeave[] = []
let flushScheduled = false
const running = new WeakMap<HTMLElement, RunningLeave>()
const measuredHeight = new WeakMap<HTMLElement, number>()

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function resetLeaveStyles(el: HTMLElement): void {
  el.style.overflow = ''
  el.style.height = ''
  el.style.flexBasis = ''
  el.style.minHeight = ''
  el.style.boxSizing = ''
  el.style.flexShrink = ''
  el.classList.remove(...DELETE_TINT_CLASSES)
}

function scheduleFlush(): void {
  if (flushScheduled) return
  flushScheduled = true
  queueMicrotask(() => {
    const items = pending
    pending = []
    flushScheduled = false
    const active = items.filter((item) => !item.cancelled)
    if (prefersReducedMotion()) {
      for (const item of active) {
        item.clear()
        item.done()
      }
      return
    }
    active.forEach((item, index) => {
      try {
        startLeave(item, index, active.length)
      } catch {
        item.clear()
        item.done()
      }
    })
  })
}

function startLeave(item: PendingLeave, index: number, total: number): void {
  const { el, intent } = item
  let delayTimer: ReturnType<typeof setTimeout> | undefined
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let safetyTimer: ReturnType<typeof setTimeout> | undefined
  let animation: Animation | undefined
  let cancelled = false
  let settled = false

  const finish = (): void => {
    if (cancelled || settled) return
    settled = true
    if (delayTimer !== undefined) clearTimeout(delayTimer)
    if (holdTimer !== undefined) clearTimeout(holdTimer)
    if (safetyTimer !== undefined) clearTimeout(safetyTimer)
    running.delete(el)
    measuredHeight.delete(el)
    // Clear in the leave `done` callback so a finished exit can't tint a later one.
    item.clear()
    item.done()
  }

  const cancel = (): void => {
    if (settled) return
    cancelled = true
    if (delayTimer !== undefined) clearTimeout(delayTimer)
    if (holdTimer !== undefined) clearTimeout(holdTimer)
    if (safetyTimer !== undefined) clearTimeout(safetyTimer)
    animation?.cancel()
    running.delete(el)
    measuredHeight.delete(el)
    resetLeaveStyles(el)
  }

  running.set(el, { cancel })

  const collapse = (): void => {
    if (cancelled) return
    if (!el.isConnected) {
      finish()
      return
    }
    try {
      const cs = getComputedStyle(el)
      const live = el.getBoundingClientRect().height
      const height = live > 0 ? live : (measuredHeight.get(el) ?? 0)
      const parent = el.parentElement
      const parsedGap = parent ? Number.parseFloat(getComputedStyle(parent).rowGap) : 0
      const gap = Number.isFinite(parsedGap) ? parsedGap : 0

      // `min-height: auto` on a flex item would ignore height: 0. Inline styles
      // override the row's `shrink-0` for the duration of the collapse. flex-basis
      // tracks height so the column flex layout actually gives the space back.
      el.style.boxSizing = 'border-box'
      el.style.minHeight = '0px'
      el.style.flexShrink = '1'
      el.style.overflow = 'hidden'
      el.style.height = `${height}px`
      el.style.flexBasis = `${height}px`

      animation = el.animate(
        [
          {
            height: `${height}px`,
            flexBasis: `${height}px`,
            opacity: 1,
            marginTop: cs.marginTop,
            marginRight: cs.marginRight,
            marginBottom: cs.marginBottom,
            marginLeft: cs.marginLeft,
            paddingTop: cs.paddingTop,
            paddingRight: cs.paddingRight,
            paddingBottom: cs.paddingBottom,
            paddingLeft: cs.paddingLeft
          },
          {
            height: '0px',
            flexBasis: '0px',
            opacity: 0,
            marginTop: '0px',
            marginRight: '0px',
            marginBottom: gap > 0 ? `${-gap}px` : '0px',
            marginLeft: '0px',
            paddingTop: '0px',
            paddingRight: '0px',
            paddingBottom: '0px',
            paddingLeft: '0px'
          }
        ],
        { duration: CARD_EXIT_COLLAPSE_MS, easing: 'ease', fill: 'forwards' }
      )
      animation.onfinish = finish
      animation.oncancel = () => {
        if (!cancelled) finish()
      }
      safetyTimer = setTimeout(finish, CARD_EXIT_COLLAPSE_MS + 50)
    } catch {
      finish()
    }
  }

  const begin = (): void => {
    if (cancelled) return
    if (!el.isConnected) {
      finish()
      return
    }
    if (intent === 'delete') {
      el.classList.add(...DELETE_TINT_CLASSES)
      holdTimer = setTimeout(collapse, CARD_EXIT_DELETE_HOLD_MS)
      return
    }
    collapse()
  }

  const delay = cardExitStaggerDelay(index, total, cardExitDuration(intent))
  if (delay > 0) delayTimer = setTimeout(begin, delay)
  else begin()
}

export function useCardExitTransition(): {
  onBeforeLeave: (el: Element) => void
  onLeave: (el: Element, done: () => void) => void
  onAfterLeave: (el: Element) => void
  onLeaveCancelled: (el: Element) => void
} {
  const kanban = useKanbanStore()

  function onBeforeLeave(el: Element): void {
    if (!(el instanceof HTMLElement) || !el.dataset.taskId) return
    // Snapshot height while the row is still in normal layout. The tint and
    // collapse wait until `onLeave`'s batch knows whether this flush is bulk.
    measuredHeight.set(el, el.getBoundingClientRect().height)
  }

  function onLeave(el: Element, done: () => void): void {
    if (!(el instanceof HTMLElement) || !el.dataset.taskId) {
      done()
      return
    }
    const taskId = el.dataset.taskId
    const recorded = kanban.exitIntentFor(taskId)
    // Filtering is instant: a fade per hidden card left ghosts trailing every
    // keystroke. Other unrecorded exits (external refresh) use the move fade.
    const intent: KanbanCardExitIntent = recorded ?? 'move'
    if (prefersReducedMotion() || (!recorded && kanban.isHiddenByFilter(taskId))) {
      kanban.clearExitIntent(taskId)
      done()
      return
    }
    pending.push({
      el,
      done,
      intent,
      clear: () => kanban.clearExitIntent(taskId),
      cancelled: false
    })
    scheduleFlush()
  }

  function onAfterLeave(el: Element): void {
    if (!(el instanceof HTMLElement)) return
    const taskId = el.dataset.taskId
    if (taskId) kanban.clearExitIntent(taskId)
    measuredHeight.delete(el)
  }

  function onLeaveCancelled(el: Element): void {
    if (!(el instanceof HTMLElement)) return
    const queued = pending.find((item) => item.el === el)
    if (queued) queued.cancelled = true
    running.get(el)?.cancel()
    const taskId = el.dataset.taskId
    if (taskId) kanban.clearExitIntent(taskId)
    measuredHeight.delete(el)
  }

  return { onBeforeLeave, onLeave, onAfterLeave, onLeaveCancelled }
}
