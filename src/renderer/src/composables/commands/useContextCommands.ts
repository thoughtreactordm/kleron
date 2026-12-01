import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useCodeStore } from '@renderer/stores/code'
import { useTerminalStore } from '@renderer/stores/terminal'
import { getTerminalInstance } from '../useThemeSync'
import { useCommandRegistry } from '../useCommandRegistry'
import type { ContextCard } from '@shared/contextCards'

export function useContextCommands(): void {
  const contextCards = useContextCardsStore()
  const codeStore = useCodeStore()
  const terminalStore = useTerminalStore()
  const { registerAction } = useCommandRegistry()

  registerAction('context:clear-all', () => contextCards.clearAll())
  registerAction('context:pin-selection', () => contextCards.pinCurrentSelection())
  registerAction('context:toggle-preview', () => contextCards.togglePreview())

  contextCards.registerSelectionProvider('editor', () => codeStore.getActiveSelectionCard())

  contextCards.registerSelectionProvider('terminal', () => {
    const tabId = terminalStore.activeTabId
    if (!tabId) return null
    const term = getTerminalInstance(tabId)
    if (!term) return null
    const text = term.getSelection()
    if (!text) return null
    const tab = terminalStore.allTabs.find((t) => t.id === tabId)
    const title = tab?.title || 'Terminal'
    const card: ContextCard = {
      id: crypto.randomUUID(),
      type: 'terminal-output',
      title,
      summary: text.length > 80 ? text.slice(0, 80) + '...' : text,
      content: text,
      source: {
        panelId: 'terminal',
        metadata: { tabId }
      },
      pinned: true,
      createdAt: Date.now()
    }
    return card
  })
}
