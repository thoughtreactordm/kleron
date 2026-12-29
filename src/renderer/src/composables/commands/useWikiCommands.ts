import { useCommandRegistry } from '../useCommandRegistry'
import { useWikiPanel } from '../useWikiPanel'
import { useWikiSearch } from '../useWikiSearch'
import { useAppStore } from '@renderer/stores/app'
import { useWikiStore } from '@renderer/stores/wiki'
import { useLayoutStore } from '@renderer/stores/layout'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'

/**
 * Wire the palette-only Wiki commands to WikiPanel actions. Back/forward also have keyboard
 * bindings (Alt+Left/Right) handled panel-scoped inside `WikiPanel.vue`; here they act on the
 * active tab from anywhere.
 */
export function useWikiCommands(): void {
  const appStore = useAppStore()
  const wikiStore = useWikiStore()
  const layout = useLayoutStore()
  const { ensureVisible, historyRequest } = useWikiPanel()
  const { openSearch } = useWikiSearch()
  const palette = useCommandPaletteStore()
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

  registerAction('wiki:open-panel', () => {
    ensureVisible()
  })

  registerAction('wiki:new-doc', () => {
    if (noProject()) return
    wikiStore.newDoc()
    ensureVisible()
  })

  registerAction('wiki:toggle-edit', () => {
    const id = wikiStore.activeTabId
    if (id) wikiStore.toggleMode(id)
  })

  registerAction('wiki:search', () => {
    ensureVisible()
    openSearch()
  })

  registerAction('palette:wiki', () => {
    palette.open('wiki')
  })

  function step(direction: 'back' | 'forward'): void {
    const id = wikiStore.activeTabId
    // With the panel off, nothing would take the request until it is on again.
    if (!id || !layout.isPanelAvailable('wiki')) return
    if (wikiStore.getTab(id)?.isDirty) {
      ensureVisible()
      historyRequest.value = direction
    } else {
      wikiStore[direction](id)
    }
  }

  registerAction('wiki:back', () => step('back'))
  registerAction('wiki:forward', () => step('forward'))
}
