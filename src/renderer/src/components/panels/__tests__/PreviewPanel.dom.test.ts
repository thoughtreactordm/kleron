import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import PreviewPanel from '@renderer/components/panels/PreviewPanel.vue'
import { useBrowserReviewTrayStore } from '@renderer/stores/browserReviewTray'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper

beforeEach(async () => {
  stubWindowApi()
  // The panel's own bridge has the same shape: `on*` subscriptions and async calls.
  Object.assign(window, { kleron: { preview: window.api } })
  const pinia = createPinia()
  setActivePinia(pinia)
  useBrowserReviewTrayStore().setTrayOpen(true)
  wrapper = mountInApp(PreviewPanel, {
    pinia,
    props: { params: { api: { id: 'preview', isVisible: true } } }
  }).wrapper
  await settle(10)
})

afterEach(() => {
  wrapper.unmount()
  document.body.innerHTML = ''
})

describe('Review Tray keyboard resize', () => {
  it('reaches both bounds and leaves them again', async () => {
    const sash = wrapper.get('[data-testid="browser-review-tray-sash"]')
    const widthAfter = async (key: string): Promise<number> => {
      press(key, {}, sash.element)
      await settle()
      return Number(sash.attributes('aria-valuenow'))
    }

    expect(await widthAfter('ArrowLeft')).toBe(336)
    expect(await widthAfter('End')).toBe(240)
    expect(await widthAfter('ArrowLeft')).toBe(256)
    expect(await widthAfter('Home')).toBe(520)
    expect(await widthAfter('ArrowRight')).toBe(504)
  })
})
