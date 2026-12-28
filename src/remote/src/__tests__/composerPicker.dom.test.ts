import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useSettingsStore } from '@renderer/stores/settings'
import type { SettingsSchema } from '@shared/settings'
import type { EffortLevel } from '@renderer/types'
import RemoteComposerPicker from '../components/RemoteComposerPicker.vue'

/**
 * The phone's new-chat picker (R1-2). What matters is the bound: the desk's
 * effort ceiling and its "show the picker" switch decide what a device may ask
 * for, and both are read from the same settings the desktop reads.
 */
let wrapper: VueWrapper | null = null

async function mountPicker(
  settings: Partial<SettingsSchema>,
  effort: EffortLevel | null = null
): Promise<void> {
  stubWindowApi()
  // The seeded store and the component must share one pinia: `mountInApp`
  // creates (and activates) its own when none is passed.
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useSettingsStore()
  for (const [key, value] of Object.entries(settings)) {
    await store.set(key as keyof SettingsSchema, value as never)
  }
  wrapper = mountInApp(RemoteComposerPicker, {
    pinia,
    props: { agentId: 'claude-opus-5.6', effort }
  }).wrapper
  await settle()
}

const effortControl = (): Element | null => wrapper!.element.querySelector('[aria-label="Effort"]')

describe('RemoteComposerPicker', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('offers an agent and an effort for a new chat', async () => {
    await mountPicker({ 'chat.effortCeiling': 'unlimited' }, 'high')
    expect(wrapper!.element.querySelector('[aria-label="Agent"]')).not.toBeNull()
    expect(effortControl()?.textContent).toContain('High')
  })

  it('shows the effort the desk will actually run, not the richer pick', async () => {
    await mountPicker({ 'chat.effortCeiling': 'medium' }, 'max')
    expect(effortControl()?.textContent).toContain('Medium')
    expect(effortControl()?.textContent).not.toContain('Max')
  })

  it('says so rather than offering effort when the desk hides the picker', async () => {
    await mountPicker({ 'chat.showEffortPicker': false }, 'high')
    expect(effortControl()).toBeNull()
    expect(wrapper!.text()).toContain('ceiling')
  })

  it('names the brand beside the model, so one list carries both', async () => {
    await mountPicker({})
    expect(wrapper!.element.querySelector('[aria-label="Agent"]')?.textContent).toContain(
      'Claude · Opus 5.6'
    )
  })
})
