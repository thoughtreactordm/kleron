import './assets/main.css'
import './assets/chat-markdown.css'
import './monaco-env'
import './monaco'
import { registerSettingsJsonSchema } from './monaco'
import { initFormatterCoordinator } from './monaco/formatterCoordinator'
import { initMarkdown } from './utils/markdown'

import { createApp } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import { createPinia } from 'pinia'
import { addCollection } from '@iconify/vue'
import lucide from '@iconify-json/lucide/icons.json'
import deviconPlain from '@iconify-json/devicon-plain/icons.json'
import simpleIcons from '@iconify-json/simple-icons/icons.json'

addCollection(lucide)
addCollection(deviconPlain)
addCollection(simpleIcons)
initMarkdown()

const popoutPanelId = new URLSearchParams(window.location.search).get('popout')

if (popoutPanelId) {
  // Popout window — mount only the panel shell, no Dockview/router/full app
  import('./components/layout/PopoutShell.vue').then(({ default: PopoutShell }) => {
    const app = createApp(PopoutShell, { panelId: popoutPanelId })
    app.use(createPinia())
    app.use(ui)
    app.mount('#app')
  })
} else {
  // Normal full app mount
  Promise.all([import('./App.vue'), import('./router')]).then(
    ([{ default: App }, { default: router }]) => {
      registerSettingsJsonSchema()

      const app = createApp(App)

      app.use(createPinia())
      app.use(ui)
      app.use(router)

      initFormatterCoordinator()

      app.mount('#app')
    }
  )
}
