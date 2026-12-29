import './assets/main.css'
import './assets/chat-markdown.css'
import { initFormatterCoordinator } from './formatting'
import { initMarkdown } from './utils/markdown'

import { createApp } from 'vue'
import ui from '@nuxt/ui/vue-plugin'
import { createPinia } from 'pinia'
import { installBundledIcons } from './icons'
import { initSettingsFilePath } from './stores/settings'
import { installRendererDiagnostics, reportBootFailure } from './diagnostics/install'
import { openExternal } from './utils/openExternal'

installBundledIcons()
initMarkdown()

function installExternalLinkHandler(): void {
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target as HTMLElement | null
      const anchor = target?.closest<HTMLAnchorElement>('a[href]')
      if (!anchor) return

      try {
        const url = new URL(anchor.href)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return
        if (url.origin === window.location.origin) return

        event.preventDefault()
        event.stopPropagation()
        void openExternal(url.toString())
      } catch {
        // Malformed links can fall through to the browser's default behavior.
      }
    },
    { capture: true }
  )
}

installExternalLinkHandler()

const popoutPanelId = new URLSearchParams(window.location.search).get('popout')

if (popoutPanelId) {
  // Popout window — mount only the panel shell, no Dockview/full app. The
  // boot splash in index.html is for the main window's startup; a popout has no
  // such sequence (and never flips `appReady`), so drop it right away.
  document.getElementById('splash')?.remove()
  import('./components/layout/PopoutShell.vue')
    .then(({ default: PopoutShell }) => {
      const app = createApp(PopoutShell, { panelId: popoutPanelId })
      installRendererDiagnostics(app, { kind: 'popout' })
      app.use(createPinia())
      app.use(ui)
      app.mount('#app')
    })
    .catch((err) => reportBootFailure('popout', err))
} else {
  import('./App.vue')
    .then(({ default: App }) => {
      // Resolves the settings.json path so an editor tab on it gets schema
      // completion, hover and lint the moment it opens.
      void initSettingsFilePath()

      const app = createApp(App)
      installRendererDiagnostics(app, { kind: 'app' })

      app.use(createPinia())
      app.use(ui)

      initFormatterCoordinator()

      app.mount('#app')
    })
    .catch((err) => reportBootFailure('app', err))
}
