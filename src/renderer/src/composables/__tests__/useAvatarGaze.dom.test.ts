import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, type Ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import { useAvatarGaze } from '../useAvatarGaze'

describe('useAvatarGaze', () => {
  let frames: FrameRequestCallback[] = []
  let origRaf: typeof window.requestAnimationFrame
  let origCancel: typeof window.cancelAnimationFrame
  let origMatchMedia: typeof window.matchMedia
  let reducedMotion = false

  function flushFrames(count = 1): void {
    for (let i = 0; i < count; i++) {
      const next = frames.shift()
      if (!next) break
      next(performance.now())
    }
  }

  beforeEach(() => {
    frames = []
    reducedMotion = false
    origRaf = window.requestAnimationFrame
    origCancel = window.cancelAnimationFrame
    origMatchMedia = window.matchMedia

    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      frames.push(cb)
      return frames.length
    })
    window.cancelAnimationFrame = vi.fn(() => {
      frames = []
    })
    window.matchMedia = vi.fn().mockImplementation(() => ({
      matches: reducedMotion,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  })

  afterEach(() => {
    window.requestAnimationFrame = origRaf
    window.cancelAnimationFrame = origCancel
    window.matchMedia = origMatchMedia
  })

  function mountHost(
    radius = 200,
    expression: FamiliarExpression = 'idle'
  ): { wrapper: VueWrapper; expr: Ref<FamiliarExpression> } {
    const expr = ref<FamiliarExpression>(expression)
    const Comp = defineComponent({
      setup() {
        const hostEl = ref<HTMLElement | null>(null)
        useAvatarGaze(hostEl, {
          radius: () => radius,
          expression: () => expr.value
        })
        return () => h('span', { ref: hostEl, class: 'fam-host' }, [h('svg', { class: 'fam' })])
      }
    })
    const wrapper = mount(Comp)
    vi.spyOn(wrapper.element, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      width: 40,
      height: 40,
      right: 140,
      bottom: 140,
      x: 100,
      y: 100,
      toJSON: () => ({})
    })
    return { wrapper, expr }
  }

  it('tracks nearby pointer, toggles .gazing, and settles to zero rAF work on pointerleave', async () => {
    const { wrapper } = mountHost(200, 'idle')
    await nextTick()
    const el = wrapper.element as HTMLElement

    // Move cursor to the right of the avatar center (120, 120) -> (180, 120)
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 180, clientY: 120 }))
    flushFrames(20)

    const lx = Number(el.style.getPropertyValue('--lx'))
    const near = Number(el.style.getPropertyValue('--near'))
    expect(lx).toBeGreaterThan(0.3)
    expect(near).toBeGreaterThan(0.25)
    expect(el.querySelector('svg.fam')?.classList.contains('gazing')).toBe(true)

    // Pointer leaves -> smoothly eases back to 0 and stops scheduling frames
    window.dispatchEvent(new PointerEvent('pointerleave'))
    flushFrames(60)
    expect(Number(el.style.getPropertyValue('--lx'))).toBe(0)
    expect(Number(el.style.getPropertyValue('--near'))).toBe(0)
    expect(el.querySelector('svg.fam')?.classList.contains('gazing')).toBe(false)
    expect(frames.length).toBe(0)

    wrapper.unmount()
  })

  it('heavily damps gaze when asleep', async () => {
    const { wrapper } = mountHost(200, 'asleep')
    await nextTick()
    const el = wrapper.element as HTMLElement

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 180, clientY: 120 }))
    flushFrames(25)

    const lx = Number(el.style.getPropertyValue('--lx'))
    expect(lx).toBeGreaterThan(0)
    expect(lx).toBeLessThan(0.15)
    expect(el.querySelector('svg.fam')?.classList.contains('gazing')).toBe(false)

    wrapper.unmount()
  })

  it('stays still under prefers-reduced-motion', async () => {
    reducedMotion = true
    const { wrapper } = mountHost(200, 'idle')
    await nextTick()
    const el = wrapper.element as HTMLElement

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 180, clientY: 120 }))
    flushFrames(10)

    expect(Number(el.style.getPropertyValue('--lx'))).toBe(0)
    expect(Number(el.style.getPropertyValue('--near'))).toBe(0)
    expect(frames.length).toBe(0)

    wrapper.unmount()
  })
})
