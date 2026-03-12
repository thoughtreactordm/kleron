import './assets/main.css'
import './monaco-env'
import './monaco'

import { createApp } from 'vue'
import App from './App.vue'
import ui from '@nuxt/ui/vue-plugin'
import router from './router'
import { createPinia } from 'pinia'
import { addCollection } from '@iconify/vue'
import lucide from '@iconify-json/lucide/icons.json'

addCollection(lucide)

const app = createApp(App)

app.use(createPinia())
app.use(ui)
app.use(router)
app.mount('#app')
