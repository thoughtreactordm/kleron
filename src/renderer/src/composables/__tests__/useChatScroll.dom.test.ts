import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, reactive, ref, type Ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { useChatScroll, type ChatScroll } from '../useChatScroll'

// Reactive fake chatStore covering every field/method `useChatScroll` reads.
const mockChatStore = reactive({
  scrollGeneration: 0,
  showEarlierSignal: null as { convId: string; seq: number } | null,
  revealMessageRequest: null as { convId: string; messageId: string } | null,
  messagesByConv: new Map<string, Array<{ id: string }>>(),
  takeRevealMessage(convId: string | null): string | null {
    const req = this.revealMessageRequest
    if (!req || req.convId !== convId) return null
    this.revealMessageRequest = null
    return req.messageId
  },
  hydrateConversation: vi.fn(async () => {}),
  getMessagesFor(convId: string | null): Array<{ id: string }> {
    if (!convId) return []
    return this.messagesByConv.get(convId) ?? []
  },
  hasMoreOlderFor: vi.fn(() => false),
  loadOlderMessages: vi.fn(async () => {})
})

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => mockChatStore
}))

vi.mock('@renderer/utils/notifyError', () => ({
  notifyError: vi.fn()
}))

/** Minimal controllable ResizeObserver stub recording observed targets. */
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  readonly observed = new Set<Element>()
  readonly observeSpy = vi.fn((el: Element) => {
    this.observed.add(el)
  })
  readonly unobserveSpy = vi.fn((el: Element) => {
    this.observed.delete(el)
  })
  readonly disconnectSpy = vi.fn(() => {
    this.observed.clear()
  })

  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this)
  }

  observe(el: Element): void {
    this.observeSpy(el)
  }
  unobserve(el: Element): void {
    this.unobserveSpy(el)
  }
  disconnect(): void {
    this.disconnectSpy()
  }

  trigger(target: Element): void {
    const entry = { target } as unknown as ResizeObserverEntry
    this.callback([entry], this as unknown as ResizeObserver)
  }
}

function setScrollMetrics(
  el: HTMLElement,
  metrics: { scrollHeight: number; clientHeight: number }
): void {
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    get: () => metrics.scrollHeight
  })
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    get: () => metrics.clientHeight
  })
}

interface MountHarnessOpts {
  convId?: string | null
  hasMessages?: boolean
  mountContentInitially?: boolean
  visible?: boolean
}

interface ScrollHarness {
  wrapper: VueWrapper
  api: ChatScroll
  container: Ref<HTMLElement | null>
  content: Ref<HTMLElement | null>
  ensureMounted: ReturnType<typeof vi.fn>
  convIdRef: Ref<string | null>
  hasMessagesRef: Ref<boolean>
  visibleRef: Ref<boolean>
  showContent: Ref<boolean>
  contentKey: Ref<number>
}

function mountScrollHarness(opts: MountHarnessOpts = {}): ScrollHarness {
  const container = ref<HTMLElement | null>(null)
  const content = ref<HTMLElement | null>(null)
  const ensureMounted = vi.fn()
  const messageList = ref<{ ensureMounted: (messageId: string) => Promise<void> } | null>({
    ensureMounted
  })
  const convIdRef = ref<string | null>(opts.convId ?? 'conv-1')
  const hasMessagesRef = ref<boolean>(opts.hasMessages ?? true)
  const visibleRef = ref<boolean>(opts.visible ?? true)
  const showContent = ref<boolean>(opts.mountContentInitially ?? true)
  const contentKey = ref(0)

  let api!: ChatScroll

  const Host = defineComponent({
    setup() {
      api = useChatScroll({
        container,
        content,
        messageList,
        convId: computed(() => convIdRef.value),
        hasMessages: computed(() => hasMessagesRef.value),
        visible: visibleRef
      })
      return () =>
        h(
          'div',
          { ref: container, 'data-testid': 'scroller' },
          showContent.value
            ? [h('div', { ref: content, key: contentKey.value, 'data-testid': 'content' })]
            : []
        )
    }
  })

  const wrapper: VueWrapper = mount(Host, { attachTo: document.body })
  return {
    wrapper,
    api,
    container,
    content,
    ensureMounted,
    convIdRef,
    hasMessagesRef,
    visibleRef,
    showContent,
    contentKey
  }
}

describe('useChatScroll (WS53-15)', () => {
  let rafQueue: Map<number, FrameRequestCallback>
  let nextRafId: number
  let wrappers: VueWrapper[] = []

  function flushRaf(now = 1000): void {
    const callbacks = [...rafQueue.values()]
    rafQueue.clear()
    for (const cb of callbacks) cb(now)
  }

  beforeEach(() => {
    FakeResizeObserver.instances = []
    rafQueue = new Map()
    nextRafId = 1
    wrappers = []

    mockChatStore.scrollGeneration = 0
    mockChatStore.showEarlierSignal = null
    mockChatStore.revealMessageRequest = null
    mockChatStore.messagesByConv = new Map()
    mockChatStore.hydrateConversation.mockClear()
    mockChatStore.hasMoreOlderFor.mockReturnValue(false)
    mockChatStore.loadOlderMessages.mockClear()

    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextRafId++
      rafQueue.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafQueue.delete(id)
    })
    // Use reduced motion so glideToBottom resolves deterministically in tests
    // when ResizeObserver fires, unless a test overrides matchMedia.
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
  })

  afterEach(() => {
    for (const w of wrappers) w.unmount()
    vi.unstubAllGlobals()
  })

  it('lands at the bottom on initial mount with pre-hydrated messages as layout settles', async () => {
    const metrics = { scrollHeight: 400, clientHeight: 300 }
    const h = mountScrollHarness({ hasMessages: true, visible: true })
    wrappers.push(h.wrapper)

    const scroller = h.container.value!
    setScrollMetrics(scroller, metrics)

    // Child markdown/Shiki/tool cards finish rendering between mount and nextTick
    metrics.scrollHeight = 1200
    await nextTick()
    expect(scroller.scrollTop).toBe(1200)

    // And layout settles further before the post-layout rAF runs
    metrics.scrollHeight = 2400
    flushRaf()
    expect(scroller.scrollTop).toBe(2400)
  })

  it('attaches ResizeObserver reactively when content mounts late or remounts', async () => {
    const metrics = { scrollHeight: 1500, clientHeight: 300 }
    const h = mountScrollHarness({ mountContentInitially: false })
    wrappers.push(h.wrapper)

    const scroller = h.container.value!
    setScrollMetrics(scroller, metrics)
    const observer = FakeResizeObserver.instances[0]
    expect(observer).toBeDefined()
    expect(h.content.value).toBeNull()
    expect(observer.observed.has(scroller)).toBe(true)

    // Content wrapper mounts conditionally after onMounted
    h.showContent.value = true
    await nextTick()
    const firstContent = h.content.value!
    expect(firstContent).not.toBeNull()
    expect(observer.observeSpy).toHaveBeenCalledWith(firstContent)

    // Content grows -> ResizeObserver drives scroll to new bottom
    metrics.scrollHeight = 2200
    observer.trigger(firstContent)
    expect(scroller.scrollTop).toBe(2200)

    // Content wrapper remounts -> old element unobserved, new element observed
    h.contentKey.value++
    await nextTick()
    const secondContent = h.content.value!
    expect(secondContent).not.toBe(firstContent)
    expect(observer.unobserveSpy).toHaveBeenCalledWith(firstContent)
    expect(observer.observeSpy).toHaveBeenCalledWith(secondContent)
  })

  it('re-applies scrollToBottom when a veiled warm space becomes visible while sticky', async () => {
    const metrics = { scrollHeight: 0, clientHeight: 0 }
    const h = mountScrollHarness({ hasMessages: true, visible: false })
    wrappers.push(h.wrapper)

    const scroller = h.container.value!
    setScrollMetrics(scroller, metrics)
    await nextTick()
    flushRaf()
    expect(scroller.scrollTop).toBe(0)

    // Space becomes visible (e.g. Hub -> space or warm space switch) without ResizeObserver firing
    metrics.scrollHeight = 3000
    metrics.clientHeight = 500
    h.visibleRef.value = true
    await nextTick()
    expect(scroller.scrollTop).toBe(3000)

    await nextTick()
    metrics.scrollHeight = 3400
    flushRaf()
    expect(scroller.scrollTop).toBe(3400)
  })

  it('preserves user scroll position across warm-space switches when deliberately scrolled up', async () => {
    const metrics = { scrollHeight: 3000, clientHeight: 500 }
    const h = mountScrollHarness({ hasMessages: true, visible: true })
    wrappers.push(h.wrapper)

    const scroller = h.container.value!
    setScrollMetrics(scroller, metrics)
    await nextTick()
    flushRaf()
    expect(scroller.scrollTop).toBe(3000)

    // Sync lastScrollTop at bottom first
    scroller.scrollTop = 2500
    scroller.dispatchEvent(new Event('scroll'))

    // User wheels up far past STICKY_THRESHOLD (200px)
    scroller.dispatchEvent(new Event('wheel'))
    scroller.scrollTop = 600
    scroller.dispatchEvent(new Event('scroll'))
    expect(h.api.showJumpToLatest.value).toBe(true)

    // Switch away to another warm space and come back
    h.visibleRef.value = false
    await nextTick()
    h.visibleRef.value = true
    await nextTick()
    flushRaf()

    // Scroll position must remain untouched
    expect(scroller.scrollTop).toBe(600)
    expect(h.api.showJumpToLatest.value).toBe(true)
  })

  it('does not snap back to bottom when a revealMessageRequest is active on mount or show', async () => {
    mockChatStore.messagesByConv.set('conv-1', [{ id: 'msg-old' }, { id: 'msg-latest' }])
    mockChatStore.revealMessageRequest = { convId: 'conv-1', messageId: 'msg-old' }

    const metrics = { scrollHeight: 3000, clientHeight: 500 }
    const h = mountScrollHarness({ convId: 'conv-1', hasMessages: true, visible: false })
    wrappers.push(h.wrapper)

    const scroller = h.container.value!
    setScrollMetrics(scroller, metrics)
    scroller.scrollTop = 0

    const targetEl = document.createElement('div')
    targetEl.dataset.messageId = 'msg-old'
    h.content.value!.appendChild(targetEl)

    // Space becomes visible while revealMessage is resolving
    h.visibleRef.value = true
    await nextTick()
    await Promise.resolve()
    await nextTick()
    flushRaf()

    expect(h.ensureMounted).toHaveBeenCalledWith('msg-old', undefined)
    // The glide lands (the target already sits where it should) and highlights it.
    for (let i = 0; i < 4; i++) {
      await nextTick()
      flushRaf()
    }
    expect(targetEl.classList.contains('chat-reveal-highlight')).toBe(true)
    expect(scroller.scrollTop).toBe(0)

    // Subsequent space switch also does not snap back to bottom (stickToBottom is false)
    h.visibleRef.value = false
    await nextTick()
    h.visibleRef.value = true
    await nextTick()
    flushRaf()
    expect(scroller.scrollTop).toBe(0)
  })

  it('waits for an unmounted segment, then lands on it', async () => {
    mockChatStore.messagesByConv.set('conv-1', [{ id: 'msg-1' }])
    const h = mountScrollHarness({ convId: 'conv-1', hasMessages: true, visible: true })
    wrappers.push(h.wrapper)
    setScrollMetrics(h.container.value!, { scrollHeight: 3000, clientHeight: 500 })
    h.container.value!.scrollTop = 0
    const msgEl = document.createElement('div')
    msgEl.dataset.messageId = 'msg-1'
    h.content.value!.appendChild(msgEl)
    const segEl = document.createElement('div')
    segEl.dataset.chatSeg = '3'
    let mounted = (): void => {}
    h.ensureMounted.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          mounted = () => {
            msgEl.appendChild(segEl)
            resolve()
          }
        })
    )

    const reveal = h.api.revealMessage('msg-1', 3)
    const frames = async (): Promise<void> => {
      for (let i = 0; i < 6; i++) {
        await nextTick()
        flushRaf()
      }
    }
    await frames()
    expect(h.ensureMounted).toHaveBeenCalledWith('msg-1', 3)
    expect(msgEl.classList.contains('chat-reveal-highlight')).toBe(false)

    mounted()
    await frames()
    await reveal
    expect(segEl.classList.contains('chat-reveal-highlight')).toBe(true)
    expect(msgEl.classList.contains('chat-reveal-highlight')).toBe(false)
  })

  it('holds a reader at the very top still while older segments mount above', async () => {
    const h = mountScrollHarness({ convId: 'conv-1', hasMessages: true, visible: true })
    wrappers.push(h.wrapper)
    const scroller = h.container.value!
    const metrics = { scrollHeight: 3000, clientHeight: 500 }
    setScrollMetrics(scroller, metrics)
    await nextTick()
    flushRaf()

    // The reader scrolls all the way up from the bottom.
    scroller.scrollTop = 2500
    scroller.dispatchEvent(new Event('scroll'))
    scroller.dispatchEvent(new WheelEvent('wheel'))
    scroller.scrollTop = 0
    scroller.dispatchEvent(new Event('scroll'))
    FakeResizeObserver.instances[0].trigger(h.content.value!)

    metrics.scrollHeight = 3400
    h.api.onTranscriptBackfill()
    expect(scroller.scrollTop).toBe(400)

    // Off the top, Chromium holds the reader's place itself.
    metrics.scrollHeight = 3700
    h.api.onTranscriptBackfill()
    expect(scroller.scrollTop).toBe(400)
  })

  it('lets a user scroll up from the bottom while older segments mount above', async () => {
    const h = mountScrollHarness({ convId: 'conv-1', hasMessages: true, visible: true })
    wrappers.push(h.wrapper)
    const scroller = h.container.value!
    const metrics = { scrollHeight: 3000, clientHeight: 500 }
    setScrollMetrics(scroller, metrics)
    await nextTick()
    flushRaf()
    scroller.scrollTop = 2500
    scroller.dispatchEvent(new Event('scroll'))
    FakeResizeObserver.instances[0].trigger(h.content.value!)

    // One notch up, not yet past the sticky distance, when a chunk lands above.
    scroller.dispatchEvent(new WheelEvent('wheel'))
    scroller.scrollTop = 2400
    scroller.dispatchEvent(new Event('scroll'))
    metrics.scrollHeight = 3800
    h.api.onTranscriptBackfill()
    expect(scroller.scrollTop).toBe(2400)

    // The browser moves the scroller by the 800px added, and the wheel goes on up.
    scroller.scrollTop = 2400 + 800 - 300
    scroller.dispatchEvent(new Event('scroll'))
    metrics.scrollHeight = 4600
    h.api.onTranscriptBackfill()
    expect(scroller.scrollTop).toBe(2900)
    expect(h.api.showJumpToLatest.value).toBe(true)
  })

  it('keeps a message unclipped until every highlight inside it has ended', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      mockChatStore.messagesByConv.set('conv-1', [{ id: 'msg-1' }])
      const h = mountScrollHarness({ convId: 'conv-1', hasMessages: true, visible: true })
      wrappers.push(h.wrapper)
      setScrollMetrics(h.container.value!, { scrollHeight: 3000, clientHeight: 500 })
      h.container.value!.scrollTop = 0

      // A reply, with an error segment inside it.
      const msgEl = document.createElement('div')
      msgEl.className = 'chat-msg-root'
      msgEl.dataset.messageId = 'msg-1'
      const errEl = document.createElement('div')
      errEl.dataset.chatSeg = '2'
      msgEl.appendChild(errEl)
      h.content.value!.appendChild(msgEl)
      // happy-dom's animations never finish: take the timed fallback so the ends can be stepped.
      for (const el of [msgEl, errEl]) Object.defineProperty(el, 'animate', { value: undefined })

      const land = async (reveal: Promise<void>): Promise<void> => {
        for (let i = 0; i < 6; i++) {
          await nextTick()
          flushRaf()
        }
        await reveal
      }
      const highlighted = (el: HTMLElement): boolean =>
        el.classList.contains('chat-reveal-highlight')
      const unclipped = (): boolean => msgEl.classList.contains('chat-reveal-host')

      await land(h.api.revealMessage('msg-1'))
      expect(highlighted(msgEl)).toBe(true)
      vi.advanceTimersByTime(1500)
      await land(h.api.revealMessage('msg-1', 2))
      expect(highlighted(errEl)).toBe(true)

      // The reply's highlight ends first; the error's wash still reaches past the message.
      vi.advanceTimersByTime(2000)
      expect(highlighted(msgEl)).toBe(false)
      expect(highlighted(errEl)).toBe(true)
      expect(unclipped()).toBe(true)

      vi.advanceTimersByTime(2000)
      expect(highlighted(errEl)).toBe(false)
      expect(unclipped()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
