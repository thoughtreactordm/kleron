import { afterEach, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { useAppShortcuts } from '@renderer/composables/useAppShortcuts'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, press, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper

afterEach(() => wrapper?.unmount())

it('opens the palette and Settings from a two-key chord', () => {
  stubWindowApi({ spacesList: async () => [], squadStatus: async () => [] })
  let onKeydown!: (e: KeyboardEvent) => void
  const Host = defineComponent({
    setup: () => {
      onKeydown = useAppShortcuts().handleCaptureKeydown
      return () => h('div', { onKeydownCapture: onKeydown }, h('input', { id: 'field' }))
    }
  })
  wrapper = mountInApp(Host).wrapper
  useSettingsStore()._applyChanged({
    'experience.mode': 'advanced',
    shortcuts: { 'commandPalette.fileSearch': 'ctrl_k p', 'settings.toggle': 'ctrl_k s' }
  })
  const field = document.querySelector('#field')

  press('k', { ctrlKey: true }, field)
  press('p', {}, field)
  expect(useCommandPaletteStore().$state).toMatchObject({ isOpen: true, mode: 'file' })

  press('k', { ctrlKey: true }, field)
  press('s', {}, field)
  expect(useSettingsNavigationStore().isOpen).toBe(true)
})
