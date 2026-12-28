import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import type { MicroRecordingClip } from '@shared/preview/recording'
import BrowserFrameScrubberModal from '@renderer/components/panels/preview/BrowserFrameScrubberModal.vue'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

const CLIP: MicroRecordingClip = {
  recordingId: 'rec-1',
  sessionId: 's1',
  tabId: null,
  pageUrl: null,
  scope: 'viewport',
  fps: 10,
  durationMs: 900,
  startedAt: 0,
  frames: Array.from({ length: 10 }, (_, frameIndex) => ({
    frameIndex,
    timestampMs: frameIndex * 100,
    width: 100,
    height: 100,
    thumbDataUri: ''
  })),
  correlatedEvents: []
}

let wrapper: VueWrapper

beforeEach(async () => {
  stubWindowApi()
  wrapper = mountInApp(BrowserFrameScrubberModal, { props: { clip: CLIP } }).wrapper
  await settle(5)
})

afterEach(() => {
  wrapper.unmount()
  document.body.innerHTML = ''
})

describe('frame scrubber arrow keys', () => {
  it('step one frame, on the slider and off it', async () => {
    const thumb = document.querySelector<HTMLElement>('[role="slider"]')!
    const frame = (): string | null => thumb.getAttribute('aria-valuenow')

    thumb.focus()
    press('ArrowRight', {}, thumb)
    await settle()
    expect(frame()).toBe('1')

    press('ArrowRight', {}, document.body)
    await settle()
    expect(frame()).toBe('2')
  })
})

describe('frame scrubber Space key', () => {
  function pressSpace(el: Element): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    el.dispatchEvent(event)
    return event
  }

  it('is left to a focused button and toggles playback elsewhere', () => {
    const discard = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Discard')
    )!
    expect(pressSpace(discard).defaultPrevented).toBe(false)
    expect(pressSpace(document.body).defaultPrevented).toBe(true)
  })
})
