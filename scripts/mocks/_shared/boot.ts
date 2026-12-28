// Boot a mock the way the renderer boots: app CSS, bundled icons, Nuxt UI, Pinia,
// the default theme applied through the real token pipeline, and a no-op window.api.
import './mocks.css'
import { createApp, markRaw, type Component } from 'vue'
import MockRoot from './MockRoot.vue'
import ui from '@nuxt/ui/vue-plugin'
import { createPinia } from 'pinia'
import { _api, addCollection } from '@iconify/vue'
import tabler from '@iconify-json/tabler/icons.json'
import { applyTheme } from '@renderer/theme/applyTheme'
import { DEFAULT_THEME_ID, selectTheme } from '@shared/theme'

export function bootMock(root: Component, mode: 'dark' | 'light' = 'dark'): void {
  document.documentElement.classList.add(mode)
  applyTheme(selectTheme({ themeId: DEFAULT_THEME_ID, mode }))
  // Tabler only (the app also bundles devicon and simple-icons); never fetch.
  // Match the renderer's viewBox crop (src/renderer/src/icons.ts) so mocks render at the same optical size.
  const inset = 1.75
  addCollection({
    ...tabler,
    left: inset,
    top: inset,
    width: (tabler.width ?? 24) - inset * 2,
    height: (tabler.height ?? 24) - inset * 2
  })
  _api.setFetch(async () => new Response(null, { status: 404 }))
  createApp(MockRoot, { root: markRaw(root) })
    .use(createPinia())
    .use(ui)
    .mount('#app')
}
