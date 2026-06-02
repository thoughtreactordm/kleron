import './assets/main.css'
import './assets/chat-markdown.css'
import './monaco-env'
import './monaco'
import { registerSettingsJsonSchema } from './monaco'
import { initFormatterCoordinator } from './monaco/formatterCoordinator'
import { initMarkdown } from './utils/markdown'

import { createApp } from 'vue'
import App from './App.vue'
import ui from '@nuxt/ui/vue-plugin'
import router from './router'
import { createPinia } from 'pinia'
import { addCollection } from '@iconify/vue'
import lucide from '@iconify-json/lucide/icons.json'
import deviconPlain from '@iconify-json/devicon-plain/icons.json'
import simpleIcons from '@iconify-json/simple-icons/icons.json'

addCollection(lucide)
addCollection(deviconPlain)
addCollection(simpleIcons)
registerSettingsJsonSchema()
initMarkdown()

const app = createApp(App)

app.use(createPinia())
app.use(ui)
app.use(router)

initFormatterCoordinator()

app.mount('#app')
