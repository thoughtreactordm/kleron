import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import HubBackdrop from '@renderer/components/hub/HubBackdrop.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

describe('HubBackdrop', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it('renders the halftone canvas by default without static SVGs', async () => {
    ;({ wrapper } = mountInApp(HubBackdrop, { props: { present: true } }))
    await settle()

    expect(wrapper.find('canvas').exists()).toBe(true)
    expect(wrapper.findAll('svg')).toHaveLength(0)
  })

  it('switches to the two static Logo SVGs when appearance.hubBackdrop is static', async () => {
    ;({ wrapper } = mountInApp(HubBackdrop, { props: { present: true } }))
    const settings = useSettingsStore()
    await settings.set('appearance.hubBackdrop', 'static')
    await settle()

    expect(wrapper.find('canvas').exists()).toBe(false)
    expect(wrapper.findAll('svg')).toHaveLength(2)
  })

  it('renders neither canvas nor SVGs when appearance.hubBackdrop is off', async () => {
    ;({ wrapper } = mountInApp(HubBackdrop, { props: { present: true } }))
    const settings = useSettingsStore()
    await settings.set('appearance.hubBackdrop', 'off')
    await settle()

    expect(wrapper.find('canvas').exists()).toBe(false)
    expect(wrapper.findAll('svg')).toHaveLength(0)
  })
})
