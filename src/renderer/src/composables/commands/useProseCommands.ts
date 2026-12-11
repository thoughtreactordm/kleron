import { useCommandRegistry } from '../useCommandRegistry'
import { useProsePanel } from '../useProsePanel'
import { useProsePins } from '../useProsePins'
import { useProsePromote } from '../useProsePromote'
import { useProseStore } from '@renderer/stores/prose'
import { useSettingsStore } from '@renderer/stores/settings'
import { dockviewApi } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { PROSE_AI_ACTIONS } from '@shared/prose'

/**
 * Wire the palette-only Prose commands. The source-mode toggle also has a
 * panel-scoped key binding handled inside `ProsePanel.vue`; here it acts on the
 * active tab from anywhere.
 */
export function useProseCommands(): void {
  const proseStore = useProseStore()
  const settingsStore = useSettingsStore()
  const { ensureVisible } = useProsePanel()
  const { pickAndPin } = useProsePins()
  const { canPromote } = useProsePromote()
  const { registerAction } = useCommandRegistry()

  registerAction('prose:toggle-source', () => {
    const id = proseStore.activeTabId
    if (id) proseStore.toggleMode(id)
  })

  function showNavigator(): void {
    if (settingsStore.get('prose.rails.navigator')) return
    settingsStore
      .set('prose.rails.navigator', true)
      .catch((err) => notifyError({ title: "Couldn't show the Prose navigator", error: err }))
  }

  // A rail turned off in settings is turned back on; a closed panel just opens.
  registerAction('prose:toggle-navigator', () => {
    if (!settingsStore.get('prose.rails.navigator')) {
      showNavigator()
    } else if (dockviewApi.value?.getPanel('prose')) {
      proseStore.navigatorToggleRequests++
    }
    ensureVisible()
  })

  registerAction('prose:pin-folder', () => void pickAndPin())

  // The panel shows the navigator rail; the navigator focuses its search box.
  registerAction('prose:search', () => {
    ensureVisible()
    proseStore.searchFocusRequested = true
  })

  // The navigator opens an inline name input in the active doc's folder.
  for (const kind of ['doc', 'folder'] as const) {
    registerAction(`prose:new-${kind}`, () => {
      showNavigator()
      ensureVisible()
      proseStore.requestCreate(kind)
    })
  }

  // The panel's confirm dialog takes it from here (WS27-15).
  registerAction('prose:promote-to-wiki', () => {
    const path = proseStore.activeTab?.filepath
    if (!canPromote(path)) {
      notifyError({
        title: 'No Prose doc to promote',
        description: path
          ? 'Only saved markdown docs inside a workspace folder, outside the wiki, can be promoted, and the Wiki panel must be turned on.'
          : 'Open a saved doc in Prose, then try again.'
      })
      return
    }
    ensureVisible()
    proseStore.promotePath = path!
  })

  // Inline AI actions on the active doc's selection (WS27-14).
  // `useProseAi` imports TipTap/ProseMirror (~650 KB); load it only when a
  // Prose doc is actually open so it stays out of the app boot chunk.
  for (const action of PROSE_AI_ACTIONS) {
    registerAction(`prose:ai-${action}`, () => {
      if (!settingsStore.get('prose.ai.enabled')) return
      const tab = proseStore.activeTab
      if (!tab) {
        notifyError({
          title: 'No Prose doc to work on',
          description: 'Open a doc in Prose and select some text, then try again.'
        })
        return
      }
      void import('../useProseAi')
        .then(({ proseAiEditor, startProseAi }) => {
          const editor = proseAiEditor(tab.id)
          if (!editor) {
            notifyError({
              title: 'No Prose doc to work on',
              description:
                'AI actions work in the visual editor. Switch this doc out of source mode, then try again.'
            })
            return
          }
          ensureVisible()
          startProseAi(tab.id, editor, action, { docName: tab.filename || tab.title || undefined })
        })
        .catch((err) => {
          notifyError({ title: 'Could not run Prose AI action', error: err })
        })
    })
  }
}
