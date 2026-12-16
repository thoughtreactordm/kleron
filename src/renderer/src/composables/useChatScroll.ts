import { nextTick, onMounted, onUnmounted, ref, watch, type ComputedRef, type Ref } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'

// ── Auto-scroll ─────────────────────────────────────────────────────────
// Two signals drive sticky-bottom, because "a part landed" is not the same
// event as "the thread got taller":
//
//   1. `chatStore.scrollGeneration` — a message or part was appended.
//   2. A ResizeObserver on the thread wrapper — parts that mount short and grow
//      a few frames later. Diff/tool cards are the worst offenders: CodePreview
//      awaits Shiki before it can emit any markup, so a card first occupies its
//      header only and then jumps by up to ~280px. Scrolling on signal 1 alone
//      pins to the pre-growth height, which is why a long run of edits walks
//      the viewport further and further off the bottom.
//
// Only the user unsticks the thread. Layout shifts fire scroll events too:
// scroll anchoring, `content-visibility` placeholders (chat-markdown.css)
// resolving to real heights, Shiki cards growing. Judging stickiness by
// distance alone let those strand the view mid-thread. So leaving the bottom
// counts only when the thread moves up right after wheel, touch, key or
// pointer input on it. Returning within the threshold re-sticks it however it
// got there.
//
// Following glides rather than snaps (`glideToBottom`): an eased approach
// that each frame re-reads the bottom, so a stream that keeps growing is
// chased smoothly. Opening a chat and panel resizes still jump instantly.
const STICKY_THRESHOLD = 200
/** Distance from the bottom at which the jump-to-latest button shows. */
const JUMP_THRESHOLD = 100
/** How long after an input event a scroll still counts as the user's. */
const USER_SCROLL_WINDOW_MS = 300
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
/** Glide time constant: about 95% of the way there after 3×. */
const GLIDE_TAU_MS = 90
/** A gap longer than this many viewports jumps most of the way first. */
const GLIDE_MAX_VIEWPORTS = 1.5
/** Older pages to fetch looking for a revealed message before giving up. */
const REVEAL_MAX_PAGES = 20
/** Class (chat-markdown.css) holding the arrival highlight's colours and shape. */
const REVEAL_HIGHLIGHT = 'chat-reveal-highlight'
/** Class rounding a square target's wash (chat-markdown.css). */
const REVEAL_ROUND = 'chat-reveal-round'
/** Class on the highlighted target's message while the highlight runs. */
const REVEAL_HOST = 'chat-reveal-host'
/** Running highlights, so a repeat reveal of one target restarts cleanly. */
const highlightRuns = new WeakMap<HTMLElement, { cancel: () => void }>()
const REVEAL_HIGHLIGHT_MS = 3400
/** ~0.5s in, ~1.5s hold, ~1.4s out, in the colours `.chat-reveal-highlight` sets. */
const REVEAL_OFF: Keyframe = {
  backgroundColor: 'transparent',
  boxShadow: '0 0 0 var(--chat-reveal-pad) transparent',
  outlineColor: 'transparent'
}
const REVEAL_ON: Keyframe = {
  backgroundColor: 'var(--chat-reveal-wash)',
  boxShadow: '0 0 0 var(--chat-reveal-pad) var(--chat-reveal-wash)',
  outlineColor: 'var(--chat-reveal-edge)'
}
/** Eases each fade on its own, as a CSS keyframes timing function would. */
const REVEAL_EASE = 'cubic-bezier(0.45, 0, 0.55, 1)'
const REVEAL_KEYFRAMES: Keyframe[] = [
  { ...REVEAL_OFF, offset: 0, easing: REVEAL_EASE },
  { ...REVEAL_ON, offset: 0.15 },
  { ...REVEAL_ON, offset: 0.58, easing: REVEAL_EASE },
  { ...REVEAL_OFF, offset: 1 }
]
/** Reveal glide time constant: softer than following the stream. */
const REVEAL_GLIDE_TAU_MS = 110
/** Longest a reveal glide chases its target before giving up. */
const REVEAL_GLIDE_MAX_MS = 1500
/** Clearance kept above a revealed target, clear of the scroller's top fade. */
const REVEAL_TOP_GAP = 32

export interface ChatScrollOptions {
  /** The scroller. */
  container: Ref<HTMLElement | null>
  /** The thread wrapper inside it, observed for growth. */
  content: Ref<HTMLElement | null>
  /** The message list, asked to mount a windowed-out message before a reveal. */
  messageList: Ref<{ ensureMounted: (messageId: string) => void } | null>
  /** The panel's conversation. */
  convId: ComputedRef<string | null>
  /** Whether the panel's thread has any messages loaded. */
  hasMessages: ComputedRef<boolean>
  /** Whether the host space/grid is currently visible (unveiled and shown). */
  visible?: Readonly<Ref<boolean>>
}

export interface ChatScroll {
  showJumpToLatest: Ref<boolean>
  scrolledFromTop: Ref<boolean>
  scrolledFromBottom: Ref<boolean>
  /** Stick to the bottom and go there: opening a chat, sending, the jump button. */
  followThread: (opts?: { smooth?: boolean }) => void
  showEarlierMessages: () => Promise<void>
  onTranscriptBackfill: () => void
  /**
   * Glide to a message in this thread (paging it in if needed) and highlight
   * it; `seg` lands on one of its segments (`data-chat-seg`), and `tone` (a
   * CSS colour, primary by default) tints the highlight. Resolves once it has
   * landed. Reports its own failures.
   */
  revealMessage: (messageId: string, seg?: number, tone?: string) => Promise<void>
}

/** Sticky-bottom scrolling, older-page reveal and search-hit reveal for one chat thread. */
export function useChatScroll(opts: ChatScrollOptions): ChatScroll {
  const chatStore = useChatStore()
  const { container } = opts

  let stickToBottom = true
  let pinFrame: number | null = null
  let settleFrame: number | null = null
  let revealFrame: number | null = null
  let pendingReveal = false
  let revealToken = 0
  let contentObserver: ResizeObserver | null = null
  let userInputAt = 0
  let pointerHeld = false
  let lastScrollTop = 0
  let glideFrame: number | null = null
  let glideAt = 0
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const showJumpToLatest = ref(false)
  /** Thread has content past its top / bottom edge, so that edge fades instead of cutting hard. */
  const scrolledFromTop = ref(false)
  const scrolledFromBottom = ref(false)

  function noteUserInput(): void {
    userInputAt = performance.now()
  }

  function onScrollKeydown(e: KeyboardEvent): void {
    if (SCROLL_KEYS.has(e.key)) noteUserInput()
  }

  function onPointerDown(): void {
    pointerHeld = true
  }

  function onPointerUp(): void {
    pointerHeld = false
  }

  function distanceFromBottom(el: HTMLElement): number {
    return el.scrollHeight - el.scrollTop - el.clientHeight
  }

  function onScroll(): void {
    const el = container.value
    if (!el) return
    const distance = distanceFromBottom(el)
    // Only upward movement can be the user leaving: a glide only ever moves
    // down, so one that starts right after a wheel to the bottom can't unstick.
    const movedUp = el.scrollTop < lastScrollTop
    lastScrollTop = el.scrollTop
    scrolledFromTop.value = el.scrollTop > 0
    scrolledFromBottom.value = distance > 4
    if (distance <= STICKY_THRESHOLD) stickToBottom = true
    else if (movedUp && (pointerHeld || performance.now() - userInputAt < USER_SCROLL_WINDOW_MS)) {
      stickToBottom = false
      cancelSettle()
      stopGlide()
    }
    showJumpToLatest.value = !stickToBottom && distance > JUMP_THRESHOLD
  }

  function scrollToBottom(): void {
    const el = container.value
    if (!el) return
    stopGlide()
    el.scrollTop = el.scrollHeight
  }

  function stopGlide(): void {
    if (glideFrame !== null) cancelAnimationFrame(glideFrame)
    glideFrame = null
  }

  function cancelSettle(): void {
    if (settleFrame !== null) cancelAnimationFrame(settleFrame)
    settleFrame = null
  }

  function isRevealing(): boolean {
    const convId = opts.convId.value
    return pendingReveal || (!!convId && chatStore.revealMessageRequest?.convId === convId)
  }

  /**
   * Snap to the bottom now and once more after Vue flushes and layout settles
   * (markdown, Shiki blocks, tool cards). Bails out if the user unsticks or a
   * search-hit reveal takes over before the frame runs.
   */
  function settleToBottom(): void {
    if (!stickToBottom || isRevealing()) return
    scrollToBottom()
    void nextTick(() => {
      if (!stickToBottom || isRevealing()) return
      scrollToBottom()
      cancelSettle()
      settleFrame = requestAnimationFrame(() => {
        settleFrame = null
        if (!stickToBottom || isRevealing()) return
        scrollToBottom()
      })
    })
  }

  /**
   * Ease toward the bottom, re-reading it every frame so growth mid-glide is
   * chased rather than overshot. Stops when the user unsticks the thread.
   */
  function glideToBottom(): void {
    const el = container.value
    if (!el) return
    if (reducedMotion.matches) {
      scrollToBottom()
      return
    }
    // A long way up: skip to a viewport-and-a-half short, then glide that.
    const maxGap = el.clientHeight * GLIDE_MAX_VIEWPORTS
    if (distanceFromBottom(el) > maxGap) el.scrollTop = el.scrollHeight - el.clientHeight - maxGap
    if (glideFrame !== null) return
    glideAt = performance.now()
    const step = (now: number): void => {
      const target = container.value
      if (!target || !stickToBottom) {
        glideFrame = null
        return
      }
      const gap = distanceFromBottom(target)
      if (gap < 1) {
        glideFrame = null
        return
      }
      const ease = 1 - Math.exp(-(now - glideAt) / GLIDE_TAU_MS)
      glideAt = now
      target.scrollTop += Math.max(1, gap * ease)
      glideFrame = requestAnimationFrame(step)
    }
    glideFrame = requestAnimationFrame(step)
  }

  /** Stick to the bottom and go there: opening a chat, sending, the jump button. */
  function followThread({ smooth = false } = {}): void {
    stickToBottom = true
    showJumpToLatest.value = false
    if (smooth) glideToBottom()
    else {
      scrollToBottom()
      pinToBottom()
    }
  }

  /**
   * Reveal the next older page of messages (WS20-9), keeping the currently
   * visible content pinned in place. The absolute scroll target is computed from
   * pre-load metrics, so it's correct regardless of any native scroll-anchoring
   * that fires while the prepended nodes lay out. Applied in a rAF so the read of
   * `scrollHeight` happens after the browser has laid the new nodes out.
   */
  async function showEarlierMessages(): Promise<void> {
    const convId = opts.convId.value
    if (!convId) return
    const el = container.value
    const prevHeight = el?.scrollHeight ?? 0
    const prevTop = el?.scrollTop ?? 0
    await chatStore.loadOlderMessages(convId)
    await nextTick()
    requestAnimationFrame(() => {
      const target = container.value
      if (target) target.scrollTop = prevTop + (target.scrollHeight - prevHeight)
    })
  }

  /**
   * Older messages were mounted above the visible ones (WS25-21). Chromium does
   * not anchor a scroller sitting at offset 0, so a short first tail would slide
   * down as they land; jumping back before paint keeps the bottom still.
   */
  function onTranscriptBackfill(): void {
    if (stickToBottom) scrollToBottom()
  }

  /**
   * Re-pin to the bottom after layout settles. Coalesced into a single rAF so a
   * burst of streaming deltas costs one scroll, and so the read of `scrollHeight`
   * happens after Vue has flushed its DOM patches (microtasks run before rAF).
   */
  function pinToBottom(): void {
    if (pinFrame !== null) return
    pinFrame = requestAnimationFrame(() => {
      pinFrame = null
      if (!stickToBottom) return
      glideToBottom()
    })
  }

  /**
   * ResizeObserver callback. The thread growing (streaming, an expanded tool
   * card's body landing at once) glides down to follow it. The scroller itself
   * resizing (a dockview tab re-shown, a panel or the composer resized) jumps,
   * since there is no motion there worth showing.
   */
  function onThreadResize(entries: ResizeObserverEntry[]): void {
    const el = container.value
    if (!el) return
    if (!stickToBottom) {
      showJumpToLatest.value = distanceFromBottom(el) > JUMP_THRESHOLD
      return
    }
    if (entries.some((e) => e.target === el)) scrollToBottom()
    else glideToBottom()
  }

  /**
   * The scrollTop that lands a revealed target: centred when it fits
   * comfortably, else its top just below the fade, so a long reply opens at its
   * start rather than somewhere in its middle. Read live each frame, because
   * rows that come on screen for the first time resize as they render.
   */
  function revealScrollTop(scroller: HTMLElement, el: HTMLElement): number {
    const view = scroller.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    const delta =
      box.height <= view.height * 0.6
        ? box.top + box.height / 2 - (view.top + view.height / 2)
        : box.top - view.top - REVEAL_TOP_GAP
    const max = scroller.scrollHeight - scroller.clientHeight
    return Math.min(max, Math.max(0, scroller.scrollTop + delta))
  }

  /**
   * Ease the thread onto a revealed target. Like `glideToBottom` it chases a
   * live target, so `content-visibility` placeholders sizing mid-flight (rows
   * never shown yet guess 400px) can't strand it on the wrong message. A long
   * way off, it jumps to a viewport and a half short first. Resolves true once
   * the target holds still, false if a newer reveal or the reader cut in.
   */
  function glideToReveal(el: HTMLElement, token: number): Promise<boolean> {
    return new Promise((resolve) => {
      const scroller = container.value
      if (!scroller) return resolve(false)
      const reduce = reducedMotion.matches
      const startedAt = performance.now()
      const lead = scroller.clientHeight * GLIDE_MAX_VIEWPORTS
      const gap0 = revealScrollTop(scroller, el) - scroller.scrollTop
      if (!reduce && Math.abs(gap0) > lead) scroller.scrollTop += gap0 - Math.sign(gap0) * lead
      let last = startedAt
      let still = 0
      const step = (now: number): void => {
        revealFrame = null
        const live = container.value
        if (
          token !== revealToken ||
          !live ||
          !el.isConnected ||
          userInputAt > startedAt ||
          now - startedAt > REVEAL_GLIDE_MAX_MS
        ) {
          return resolve(
            token === revealToken && !!live && el.isConnected && userInputAt <= startedAt
          )
        }
        const gap = revealScrollTop(live, el) - live.scrollTop
        if (Math.abs(gap) < 1) {
          // Two still frames: the target and the rows above it have settled.
          if (++still >= 2) return resolve(true)
        } else {
          still = 0
          const ease = reduce ? 1 : 1 - Math.exp(-(now - last) / REVEAL_GLIDE_TAU_MS)
          // scrollTop rounds to whole pixels, so a sub-pixel step would never
          // arrive: finish the last stretch in one go.
          const step = gap * ease
          live.scrollTop += Math.abs(step) < 1 ? gap : step
        }
        last = now
        revealFrame = requestAnimationFrame(step)
      }
      revealFrame = requestAnimationFrame(step)
    })
  }

  /**
   * The arrival highlight: a soft wash that fades in, holds and fades out. It
   * runs through the Web Animations API, not a CSS `animation`, because the
   * target may carry its own (`.chat-entrance`'s fade-in): swapping the
   * `animation` property in and out would replay that fade when the highlight
   * ends, which reads as a flash.
   */
  function highlightReveal(el: HTMLElement, tone?: string): void {
    // The wash reaches past `el`, so its message drops paint containment meanwhile.
    const host = el.closest<HTMLElement>('.chat-msg-root') ?? el
    highlightRuns.get(el)?.cancel()
    if (tone) el.style.setProperty('--chat-reveal-tone', tone)
    else el.style.removeProperty('--chat-reveal-tone')
    host.classList.add(REVEAL_HOST)
    if (!el.classList.contains(REVEAL_ROUND) && getComputedStyle(el).borderTopLeftRadius === '0px')
      el.classList.add(REVEAL_ROUND)
    el.classList.add(REVEAL_HIGHLIGHT)
    const end = (): void => {
      if (highlightRuns.get(el) !== run) return
      highlightRuns.delete(el)
      el.classList.remove(REVEAL_HIGHLIGHT, REVEAL_ROUND)
      el.style.removeProperty('--chat-reveal-tone')
      // Another highlight in the same message (a reply, then an error inside it)
      // still needs the containment lifted until it ends too.
      if (!host.matches(`.${REVEAL_HIGHLIGHT}`) && !host.querySelector(`.${REVEAL_HIGHLIGHT}`))
        host.classList.remove(REVEAL_HOST)
    }
    // Without Element.animate the wash shows flat for the same time, then clears.
    const run: Animation | { cancel: () => void } =
      typeof el.animate === 'function'
        ? el.animate(REVEAL_KEYFRAMES, REVEAL_HIGHLIGHT_MS)
        : { cancel: () => {} }
    highlightRuns.set(el, run)
    if ('finished' in run) {
      // A cancelled run (a repeat reveal of the same target) rejects; the new run owns cleanup.
      run.finished.then(end, () => {})
    } else setTimeout(end, REVEAL_HIGHLIGHT_MS)
  }

  /** A message's own element matching `selector`, skipping nested (subagent) transcripts. */
  function ownPart(msgEl: HTMLElement, selector: string): HTMLElement | null {
    for (const el of msgEl.querySelectorAll<HTMLElement>(selector)) {
      if (el.closest('[data-message-id]') === msgEl) return el
    }
    return null
  }

  /** Page older history in until `messageId` is loaded, then glide to it and highlight it. */
  async function revealMessage(
    convId: string,
    messageId: string,
    seg?: number,
    tone?: string
  ): Promise<void> {
    const token = ++revealToken
    pendingReveal = true
    stickToBottom = false
    cancelSettle()
    stopGlide()
    try {
      await chatStore.hydrateConversation(convId)
      const loaded = (): boolean => chatStore.getMessagesFor(convId).some((m) => m.id === messageId)
      for (let page = 0; !loaded() && chatStore.hasMoreOlderFor(convId); page++) {
        if (page === REVEAL_MAX_PAGES) break
        await chatStore.loadOlderMessages(convId)
      }
      if (!loaded()) {
        if (token === revealToken) pendingReveal = false
        notifyError({
          title: 'Message not found',
          description:
            'That chat no longer has the message. It may have been cleared or deleted. Search again for a fresh result.'
        })
        return
      }
      // Leave the reader at the message rather than re-pinning to the bottom.
      stickToBottom = false
      opts.messageList.value?.ensureMounted(messageId)
      await nextTick()
      await new Promise<void>((resolve) => {
        if (revealFrame !== null) cancelAnimationFrame(revealFrame)
        revealFrame = requestAnimationFrame(() => {
          revealFrame = null
          resolve()
        })
      })
      if (token !== revealToken) return
      const msgEl = container.value?.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(messageId)}"]`
      )
      if (!msgEl) {
        pendingReveal = false
        return
      }
      // A segment can be missing (Quiet hides tool rounds): land on the message.
      // A whole message lands on its content (a user's bubble, not the row).
      const el =
        (seg !== undefined && ownPart(msgEl, `[data-chat-seg="${seg}"]`)) ||
        ownPart(msgEl, '[data-slot="content"]') ||
        msgEl
      const landed = await glideToReveal(el, token)
      if (token === revealToken) pendingReveal = false
      if (landed) highlightReveal(el, tone)
    } catch (err) {
      if (token === revealToken) pendingReveal = false
      throw err
    }
  }

  onMounted(() => {
    const scroller = container.value
    if (scroller) {
      scroller.addEventListener('scroll', onScroll, { passive: true })
      scroller.addEventListener('wheel', noteUserInput, { passive: true })
      scroller.addEventListener('touchmove', noteUserInput, { passive: true })
      scroller.addEventListener('keydown', onScrollKeydown)
      scroller.addEventListener('pointerdown', onPointerDown)
    }
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    settleToBottom()
    contentObserver = new ResizeObserver(onThreadResize)
    // The thread growing (streaming, late-sizing cards) and the scroller itself
    // resizing: a dockview tab re-shown or a panel resized keeps its bottom.
    if (opts.content.value) contentObserver.observe(opts.content.value)
    if (scroller) contentObserver.observe(scroller)
  })

  onUnmounted(() => {
    const scroller = container.value
    if (scroller) {
      scroller.removeEventListener('scroll', onScroll)
      scroller.removeEventListener('wheel', noteUserInput)
      scroller.removeEventListener('touchmove', noteUserInput)
      scroller.removeEventListener('keydown', onScrollKeydown)
      scroller.removeEventListener('pointerdown', onPointerDown)
    }
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
    contentObserver?.disconnect()
    contentObserver = null
    if (pinFrame !== null) cancelAnimationFrame(pinFrame)
    if (revealFrame !== null) cancelAnimationFrame(revealFrame)
    cancelSettle()
    stopGlide()
  })

  // Attach/re-attach ResizeObserver whenever the content wrapper mounts late
  // or remounts after `onMounted`.
  watch(opts.content, (next, prev) => {
    if (!contentObserver) return
    if (prev) contentObserver.unobserve(prev)
    if (next) contentObserver.observe(next)
  })

  // A warm space hidden behind the Hub or another space skips layout/resizes
  // while veiled; re-apply the bottom pin when it becomes visible again,
  // without overriding a user who intentionally scrolled up.
  if (opts.visible) {
    watch(opts.visible, (visible, wasVisible) => {
      if (visible && !wasVisible && stickToBottom && !isRevealing()) {
        settleToBottom()
      }
    })
  }

  watch(() => chatStore.scrollGeneration, pinToBottom)

  // A chat opens at its latest message. Panels bound to one conversation remount
  // on a switch, but the welcome embed follows the store's focused chat in
  // place, and a cold hydrate fills an empty thread after mount; either way the
  // previous scroll state must not decide where the new thread lands.
  watch(opts.convId, () =>
    nextTick(() => {
      if (!isRevealing()) followThread()
    })
  )
  watch(opts.hasMessages, (hasMessages) => {
    if (hasMessages) {
      nextTick(() => {
        if (!isRevealing()) followThread()
      })
    }
  })

  // WS20-9: the command palette can't run this panel's anchored scroll itself, so
  // it bumps a store signal; the panel bound to that conversation responds here.
  watch(
    () => chatStore.showEarlierSignal,
    (sig) => {
      if (sig && sig.convId === opts.convId.value) void showEarlierMessages()
    }
  )

  // A `chat_search` hit parks its target in the store, because this panel may
  // only now be mounting or swapping to that conversation; `immediate` lets a
  // freshly mounted panel take it.
  watch(
    () => [chatStore.revealMessageRequest, opts.convId.value] as const,
    ([req, convId]) => {
      if (!req || !convId || req.convId !== convId) return
      const messageId = chatStore.takeRevealMessage(convId)
      if (messageId) void revealMessage(convId, messageId)
    },
    { immediate: true }
  )

  return {
    showJumpToLatest,
    scrolledFromTop,
    scrolledFromBottom,
    followThread,
    showEarlierMessages,
    onTranscriptBackfill,
    revealMessage: async (messageId, seg, tone) => {
      const convId = opts.convId.value
      if (!convId) return
      try {
        await revealMessage(convId, messageId, seg, tone)
      } catch (err) {
        notifyError({ title: "Couldn't jump to that message", error: err })
      }
    }
  }
}
