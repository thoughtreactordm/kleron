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

// `crypto.randomUUID` is unavailable on plain HTTP origins; polyfill via
// `getRandomValues` so chat message IDs still work outside HTTPS/localhost.
if (
  typeof globalThis.crypto !== 'undefined' &&
  typeof globalThis.crypto.randomUUID !== 'function'
) {
  globalThis.crypto.randomUUID = (): `${string}-${string}-${string}-${string}-${string}` => {
    const bytes = new Uint8Array(16)
    globalThis.crypto.getRandomValues(bytes)
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }
}

installBundledIcons()
initMarkdown()
// Before the first paint, and before there is a desktop to ask: the pairing
// screen is a Kleron screen too.
applyDefaultTheme()

const app = createApp(App)
app.use(createPinia())
app.use(ui)
app.mount('#app')
