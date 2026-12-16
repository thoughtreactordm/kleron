/**
 * The remote client's entry (spec-kleron-remote §3.5).
 *
 * Deliberately thin. Everything that decides what the phone can do lives on the
 * desktop (the allowlist, the guards, the policy overlay); everything the phone
 * renders is the renderer's own components. This file only mounts the gate that
 * stands between "not paired yet" and both of those.
 */
import '@renderer/assets/main.css'
import '@renderer/assets/chat-markdown.css'
import { createApp } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import { createPinia } from 'pinia'
import { installBundledIcons } from '@renderer/icons'
import { initMarkdown } from '@renderer/utils/markdown'
import { applyDefaultTheme } from './shim/theme'
import App from './App.vue'

installBundledIcons()
initMarkdown()
// Before the first paint, and before there is a desktop to ask: the pairing
// screen is a Kleron screen too.
applyDefaultTheme()

const app = createApp(App)
app.use(createPinia())
app.use(ui)
app.mount('#app')
