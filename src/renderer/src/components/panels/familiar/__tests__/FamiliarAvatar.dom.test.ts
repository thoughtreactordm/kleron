import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import FamiliarAvatar from '../avatar/FamiliarAvatar.vue'

const avatarCss = readFileSync(resolve(__dirname, '../avatar/avatar.css'), 'utf8')

describe('FamiliarAvatar', () => {
  let frames: FrameRequestCallback[] = []
  let origRaf: typeof window.requestAnimationFrame
  let origCancel: typeof window.cancelAnimationFrame
  let origMatchMedia: typeof window.matchMedia

  function flushFrames(count = 1): void {
    for (let i = 0; i < count; i++) {
      const next = frames.shift()
      if (!next) break
      next(performance.now())
    }
  }

  function mockHostRect(wrapper: VueWrapper, size: number): HTMLElement {
    const host = wrapper.find('.fam-host').element as HTMLElement
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      width: size,
      height: size,
      right: 100 + size,
      bottom: 100 + size,
      x: 100,
      y: 100,
      toJSON: () => ({})
    })
    return host
  }

  beforeEach(() => {
    frames = []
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
      matches: false,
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

  it('disables cursor gaze and marks badge avatars (<= 36px) flat with a circular ring', async () => {
    const wrapper = mount(FamiliarAvatar, {
      props: { expression: 'idle', size: 30, gaze: 180 }
    })
    const el = mockHostRect(wrapper, 30)
    await nextTick()

    const svg = wrapper.find('svg.fam')
    expect(svg.exists()).toBe(true)
    expect(svg.classes()).toContain('badge')
    expect(svg.classes()).toContain('flat')
    expect(wrapper.find('circle.badge-ring').exists()).toBe(true)

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 160, clientY: 115 }))
    flushFrames(10)

    expect(el.style.getPropertyValue('--lx')).toBe('')
    expect(svg.classes()).not.toContain('gazing')
    expect(frames.length).toBe(0)

    wrapper.unmount()
  })

  it('disables cursor gaze and marks non-badge avatars below 44px flat', async () => {
    const wrapper = mount(FamiliarAvatar, {
      props: { expression: 'idle', size: 40, badge: false, gaze: 180 }
    })
    const el = mockHostRect(wrapper, 40)
    await nextTick()

    const svg = wrapper.find('svg.fam')
    expect(svg.classes()).not.toContain('badge')
    expect(svg.classes()).toContain('flat')

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 160, clientY: 120 }))
    flushFrames(10)

    expect(el.style.getPropertyValue('--lx')).toBe('')
    expect(svg.classes()).not.toContain('gazing')
    expect(frames.length).toBe(0)

    wrapper.unmount()
  })

  it('enables cursor gaze and omits .flat on full portraits (>= 44px)', async () => {
    const wrapper = mount(FamiliarAvatar, {
      props: { expression: 'idle', size: 44, badge: false, gaze: 180 }
    })
    const el = mockHostRect(wrapper, 44)
    await nextTick()

    const svg = wrapper.find('svg.fam')
    expect(svg.classes()).not.toContain('badge')
    expect(svg.classes()).not.toContain('flat')

    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 180, clientY: 122 }))
    flushFrames(20)

    expect(Number(el.style.getPropertyValue('--lx'))).toBeGreaterThan(0.25)
    expect(svg.classes()).toContain('gazing')

    wrapper.unmount()
  })

  it('gates 3D perspective transforms in avatar.css to non-badge, non-flat portraits', () => {
    expect(avatarCss).toContain('svg.fam:not(.badge):not(.flat)')
    expect(avatarCss).not.toMatch(/svg\.fam\.badge\s*\{[^}]*perspective\(/s)
    expect(avatarCss).not.toMatch(/svg\.fam\s*\{[^}]*perspective\(/s)
  })
})
