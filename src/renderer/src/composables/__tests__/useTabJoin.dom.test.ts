import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, effectScope, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'
import {
  hairlinePx,
  joinsAtEnd,
  joinsAtStart,
  useTabJoin,
  type TabJoin
} from '@renderer/composables/useTabJoin'

interface MockResizeRecord {
  targets: Set<Element>
  trigger: () => void
}

describe('useTabJoin & TabJoinSeam', () => {
  const originalDpr = window.devicePixelRatio
  const OriginalResizeObserver = globalThis.ResizeObserver
  let resizeObservers: MockResizeRecord[] = []
  let rafQueue: FrameRequestCallback[] = []
  let nextRafId = 1

  function setDpr(value: number): void {
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      value
    })
  }

  function flushRaf(frames = 2): void {
    for (let i = 0; i < frames; i++) {
      const batch = rafQueue
      rafQueue = []
      for (const cb of batch) cb(performance.now())
    }
  }

  function mockRect(
    el: HTMLElement,
    rect: { left: number; top: number; width: number; height: number }
  ): void {
    el.getBoundingClientRect = () =>
      ({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({})
      }) as DOMRect
  }

  beforeEach(() => {
    resizeObservers = []
    rafQueue = []
    nextRafId = 1
    setDpr(1)

    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      rafQueue.push(cb)
      return nextRafId++
    })
    vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {})

    globalThis.ResizeObserver = class {
      private record: MockResizeRecord
      constructor(cb: ResizeObserverCallback) {
        this.record = {
          targets: new Set<Element>(),
          trigger: () => cb([], this as unknown as ResizeObserver)
        }
        resizeObservers.push(this.record)
      }
      observe(target: Element): void {
        this.record.targets.add(target)
      }
      unobserve(target: Element): void {
        this.record.targets.delete(target)
      }
      disconnect(): void {
        this.record.targets.clear()
      }
    } as unknown as typeof ResizeObserver
  })

  afterEach(() => {
    setDpr(originalDpr || 1)
    globalThis.ResizeObserver = OriginalResizeObserver
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('computes device-pixel hairline width across <1x, 1x, fractional >1x and 2x scales', () => {
    expect(hairlinePx(1)).toBe(1)
    expect(hairlinePx(2)).toBe(1)
    expect(hairlinePx(0.9)).toBeCloseTo(1 / 0.9, 5)
    expect(hairlinePx(0.8)).toBeCloseTo(1.25, 5)
    expect(hairlinePx(1.25)).toBeCloseTo(0.8, 5)
    expect(hairlinePx(1.5)).toBeCloseTo(1 / 1.5, 5)
  })

  it('preserves device-pixel gap and covers the trigger ring at 90% UI Scale (dpr 0.9)', async () => {
    setDpr(0.9)

    const button = document.createElement('button')
    button.setAttribute('aria-controls', 'sheet-90')
    const wrapper = document.createElement('div')
    const content = document.createElement('div')
    content.id = 'sheet-90'
    content.dataset.side = 'bottom'
    wrapper.appendChild(content)
    document.body.append(button, wrapper)

    // Reproduce the 90% zoom bug: trigger bottom snaps to 32 device px (35.5556 CSS px)
    // while sheet top snaps to 40 device px (44.4444 CSS px) — an 8-device-px gap that
    // `Math.round(gap)` previously truncated to 8 CSS px (7.2 -> 7 device px).
    mockRect(button, { left: 32.2222, top: 4.4444, width: 52.2222, height: 30.7556 })
    mockRect(wrapper, { left: 32.2222, top: 44.4444, width: 224.4444, height: 300 })

    const open = ref(false)
    const scope = effectScope()
    const state = scope.run(() =>
      useTabJoin(
        () => open.value,
        () => button
      )
    )!

    open.value = true
    await nextTick()
    await nextTick()
    flushRaf(2)

    const j = state.join.value
    expect(j).not.toBeNull()
    expect(j!.hairline).toBeCloseTo(1 / 0.9, 5)
    // Snapped gap in device pixels: 40 - 32 = 8 device px = 8 / 0.9 CSS px (not 8.0 CSS px).
    expect(j!.reach * 0.9).toBeCloseTo(8, 5)
    expect(joinsAtStart(j!)).toBe(true)
    expect(state.sheetCornerClass.value).toBe('rounded-tl-none')

    // Mount TabJoinSeam and verify the bridge overlaps one full hairline into the trigger
    // and aligns its side borders by one device hairline rather than hardcoded 1 CSS px.
    const Host = defineComponent({
      setup: () => () => h(TabJoinSeam, { join: state.join.value })
    })
    const seamWrapper = mount(Host)
    const spans = seamWrapper.findAll('span')
    const bridge = spans[0].element as HTMLElement
    // Bridge height = 8 device px gap + 1 device px hairline overlap = 9 device px (10 CSS px).
    expect(parseFloat(bridge.style.height) * 0.9).toBeCloseTo(9, 4)
    expect(parseFloat(bridge.style.left) * 0.9).toBeCloseTo(-1, 4)

    seamWrapper.unmount()
    scope.stop()
  })

  it('tracks trigger width changes while open (model selector label / badge growth)', async () => {
    const button = document.createElement('button')
    button.setAttribute('aria-controls', 'agent-sheet')
    const wrapper = document.createElement('div')
    const content = document.createElement('div')
    content.id = 'agent-sheet'
    content.dataset.side = 'top'
    wrapper.appendChild(content)
    document.body.append(button, wrapper)

    let triggerWidth = 160
    button.getBoundingClientRect = () =>
      ({
        left: 24,
        top: 508,
        width: triggerWidth,
        height: 28,
        right: 24 + triggerWidth,
        bottom: 536,
        x: 24,
        y: 508,
        toJSON: () => ({})
      }) as DOMRect
    mockRect(wrapper, { left: 24, top: 100, width: 544, height: 400 })

    const open = ref(true)
    const scope = effectScope()
    const state = scope.run(() =>
      useTabJoin(
        () => open.value,
        () => button,
        () => 'top'
      )
    )!

    // Trigger watch(active) from closed -> open
    open.value = false
    await nextTick()
    open.value = true
    await nextTick()
    await nextTick()
    flushRaf(2)

    expect(state.join.value?.length).toBe(160)
    // Verify the ResizeObserver is watching the trigger button as well as the sheet content.
    const activeObserver = resizeObservers.find((r) => r.targets.size > 0)
    expect(activeObserver?.targets.has(button)).toBe(true)
    expect(activeObserver?.targets.has(content)).toBe(true)

    // Widen the trigger while the sheet stays open and fixed-size (e.g. toggling Auto badge
    // or switching to "Gemini 4 Carbon (Medium)").
    triggerWidth = 238
    activeObserver!.trigger()
    // Should update on the very first animation frame once already placed.
    flushRaf(1)
    expect(state.join.value?.length).toBe(238)

    open.value = false
    await nextTick()
    expect(activeObserver?.targets.size).toBe(0)
    scope.stop()
  })

  it('renders flush-join seam spanning two hairlines when reach is 0', () => {
    const join: TabJoin = {
      side: 'bottom',
      offset: 0,
      length: 64,
      extent: 224,
      reach: 0,
      hairline: 1 / 0.9
    }
    const wrapper = mount(TabJoinSeam, { props: { join } })
    const spans = wrapper.findAll('span')
    // No bridge span when reach is 0; first span is the seam, second is the trailing flare.
    expect(spans).toHaveLength(2)
    const seam = spans[0].element as HTMLElement
    expect(parseFloat(seam.style.height)).toBeCloseTo(2 / 0.9, 4)
    expect(parseFloat(seam.style.top)).toBeCloseTo(-2 / 0.9, 4)
    expect(joinsAtEnd(join)).toBe(false)
    wrapper.unmount()
  })

  it('marks flush-top side joins for a continuous top sheen rim and omits it on shifted or bottom joins', async () => {
    const button = document.createElement('button')
    button.setAttribute('aria-controls', 'peek-sheet')
    const wrapper = document.createElement('div')
    const content = document.createElement('div')
    content.id = 'peek-sheet'
    content.dataset.side = 'right'
    wrapper.appendChild(content)
    document.body.append(button, wrapper)

    // Flush-top side join (offset 0, reach 8)
    mockRect(button, { left: 12, top: 40, width: 260, height: 80 })
    mockRect(wrapper, { left: 280, top: 40, width: 320, height: 220 })

    const open = ref(false)
    const scope = effectScope()
    const state = scope.run(() =>
      useTabJoin(
        () => open.value,
        () => button,
        () => 'right'
      )
    )!

    open.value = true
    await nextTick()
    await nextTick()
    flushRaf(2)

    expect(state.triggerClass.value).toContain('fx-tab-join-start')
    const flushSeam = mount(TabJoinSeam, { props: { join: state.join.value } })
    const flushSpans = flushSeam.findAll('span')
    expect(flushSpans[0].attributes('data-fx-join-rim')).toBe('top')
    expect(flushSpans[1].attributes('data-fx-join-rim')).toBe('top')
    flushSeam.unmount()

    // Shifted side join (offset 40, not flush at top)
    const shiftedJoin: TabJoin = {
      side: 'right',
      offset: 40,
      length: 80,
      extent: 220,
      reach: 8,
      hairline: 1
    }
    const shiftedSeam = mount(TabJoinSeam, { props: { join: shiftedJoin } })
    expect(shiftedSeam.findAll('[data-fx-join-rim]')).toHaveLength(0)
    shiftedSeam.unmount()

    // Bottom join flush at start
    const bottomJoin: TabJoin = {
      side: 'bottom',
      offset: 0,
      length: 80,
      extent: 220,
      reach: 8,
      hairline: 1
    }
    const bottomSeam = mount(TabJoinSeam, { props: { join: bottomJoin } })
    expect(bottomSeam.findAll('[data-fx-join-rim]')).toHaveLength(0)
    bottomSeam.unmount()

    scope.stop()
  })

  it('retains join and trigger classes through a sheet close animation until animationend', async () => {
    const button = document.createElement('button')
    button.setAttribute('aria-controls', 'closing-sheet')
    const wrapper = document.createElement('div')
    const content = document.createElement('div')
    content.id = 'closing-sheet'
    content.dataset.side = 'right'
    content.dataset.state = 'open'
    content.style.animationName = 'fade-out'
    const child = document.createElement('span')
    content.appendChild(child)
    wrapper.appendChild(content)
    document.body.append(button, wrapper)

    mockRect(button, { left: 12, top: 40, width: 260, height: 80 })
    mockRect(wrapper, { left: 280, top: 40, width: 288, height: 220 })

    const open = ref(false)
    const scope = effectScope()
    const state = scope.run(() =>
      useTabJoin(
        () => open.value,
        () => button,
        () => 'right'
      )
    )!

    open.value = true
    await nextTick()
    await nextTick()
    flushRaf(2)

    expect(state.join.value).not.toBeNull()
    expect(state.triggerClass.value).toContain('fx-tab-join-start')

    const activeObserver = resizeObservers.find((r) => r.targets.size > 0)
    expect(activeObserver?.targets.size).toBeGreaterThan(0)

    // Reka marks the sheet closed before its CSS exit animation finishes.
    content.dataset.state = 'closed'
    open.value = false
    await nextTick()
    await nextTick()

    // Observers disconnect immediately, while join + classes hold through fade-out.
    expect(activeObserver?.targets.size).toBe(0)
    expect(state.join.value).not.toBeNull()
    expect(state.sheetCornerClass.value).toBe('rounded-tl-none')
    expect(state.triggerClass.value).toContain('fx-tab-join-start')

    // Descendant animations (e.g. running agent spinners) must not cancel retention.
    child.dispatchEvent(new Event('animationend', { bubbles: true }))
    expect(state.join.value).not.toBeNull()

    // Once the sheet's own close animation ends, everything clears.
    content.dispatchEvent(new Event('animationend', { bubbles: true }))
    expect(state.join.value).toBeNull()
    expect(state.sheetCornerClass.value).toBe('')
    expect(state.triggerClass.value).toBe('')

    scope.stop()
  })
})
