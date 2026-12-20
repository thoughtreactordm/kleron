import { useCommandRegistry } from '../useCommandRegistry'
import { useEditorPanel } from '../useEditorPanel'
import { useWikiPanel } from '../useWikiPanel'
import { requestScopeDeck } from '../useScopeDeck'
import { dockviewApi, useLayoutStore } from '@renderer/stores/layout'
import { useAppStore } from '@renderer/stores/app'
import { useCodeStore } from '@renderer/stores/code'
import { useWikiStore } from '@renderer/stores/wiki'
import { panelKind } from '@shared/panelId'

/**
 * The Scope Deck commands of the panels that open things. Each shows the
 * panel the deck belongs to (the active instance, or a fresh empty one) and
 * asks that instance's deck to open. The Kanban deck has its own command.
 */
export function useScopeDeckCommands(): void {
  const appStore = useAppStore()
  const layout = useLayoutStore()
  const codeStore = useCodeStore()
  const wikiStore = useWikiStore()
  const editorPanel = useEditorPanel()
  const wikiPanel = useWikiPanel()
  const toast = useToast()
  const { registerAction } = useCommandRegistry()

  /** True (and warns) when no project is open — callers should bail. */
  function noProject(): boolean {
    if (appStore.currentProject) return false
    toast.add({
      title: 'No project open',
      color: 'warning',
      icon: 'i-tabler-alert-triangle'
    })
    return true
  }

  /**
   * The panel of `kind` to open the deck in: the active one, else the most
   * recently used, else a new empty one. '' when the panel type is off (the
   * layout guard says so) or the grid is not ready.
   */
  function targetPanel(kind: 'artifact' | 'media'): string {
    const api = dockviewApi.value
    if (!api) return ''
    const active = api.activePanel
    if (active && panelKind(active.id) === kind) return active.id
    const ids = api.panels.map((p) => p.id).filter((id) => panelKind(id) === kind)
    const recent = layout.panelMru.find((id) => ids.includes(id)) ?? ids[0]
    if (recent) {
      api.getPanel(recent)?.api.setActive()
      return recent
    }
    const created = layout.addInstancePanel(kind)
    if (created) api.getPanel(created)?.api.setActive()
    return created
  }

  registerAction('editor:open-scope-deck', () => {
    if (noProject() || !layout.guardPanel('editor')) return
    editorPanel.ensureVisible()
    requestScopeDeck(codeStore.activeInstanceId)
  })

  registerAction('wiki:open-scope-deck', () => {
    if (noProject() || !layout.guardPanel('wiki')) return
    wikiPanel.ensureVisible()
    requestScopeDeck(wikiStore.activeInstanceId)
  })

  function openPanelDeck(kind: 'artifact' | 'media'): void {
    if (noProject()) return
    const id = targetPanel(kind)
    if (id) requestScopeDeck(id)
  }

  registerAction('artifact:open-scope-deck', () => openPanelDeck('artifact'))
  registerAction('media:open-scope-deck', () => openPanelDeck('media'))
}
