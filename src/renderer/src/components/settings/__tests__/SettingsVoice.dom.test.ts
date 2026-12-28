import { afterEach, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import SettingsVoice from '@renderer/components/settings/SettingsVoice.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper

afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
})

it('lists the system voices once the browser has loaded them', async () => {
  const voices: { name: string; lang: string; localService: boolean }[] = []
  const synth = Object.assign(new EventTarget(), { getVoices: () => voices, cancel: vi.fn() })
  vi.stubGlobal('speechSynthesis', synth)
  stubWindowApi()
  wrapper = mountInApp(SettingsVoice).wrapper
  const settings = useSettingsStore()
  settings.set('chat.speech.enabled', true)
  settings.set('chat.speech.tts.enabled', true)
  settings.set('chat.speech.tts.provider', 'system')
  await settle()

  const labels = (): string[] =>
    wrapper
      .findAllComponents({ name: 'SelectMenu' })
      .flatMap((menu) => (menu.props('items') as { label: string }[]).map((item) => item.label))
  expect(labels()).not.toContain('Samantha')

  voices.push({ name: 'Samantha', lang: 'en-US', localService: true })
  synth.dispatchEvent(new Event('voiceschanged'))
  await settle()
  expect(labels()).toContain('Samantha')
})
