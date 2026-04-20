import { ref } from 'vue'
import { dockviewApi } from '@renderer/stores/layout'

/**
 * Minimal composable for opening a markdown file in the MarkdownPanel.
 *
 * Since MarkdownPanel is a dockview panel (not a route), opening a markdown
 * file means:
 *  1. Recording the file path so MarkdownPanel can read it reactively.
 *  2. Ensuring the panel is visible and focused in the dockview layout.
 *
 * The panel is added to the right slot if it is not already present in the
 * current layout (e.g. when using Building or Debugging presets).
 */

/** Reactive path of the currently requested markdown file. */
export const markdownFilePath = ref<string | null>(null)

export function useMarkdownPanel(): {
  openMarkdown: (filePath: string) => void
} {
  function openMarkdown(filePath: string): void {
    markdownFilePath.value = filePath

    const api = dockviewApi.value
    if (!api) return

    const existing = api.getPanel('markdown')
    if (existing) {
      existing.focus()
    } else {
      // Panel not in the current layout — add it to the right of chat.
      const reference = api.getPanel('chat') ?? undefined
      api.addPanel({
        id: 'markdown',
        component: 'markdownPanel',
        title: 'Markdown',
        ...(reference
          ? { position: { direction: 'right', referencePanel: reference.id } }
          : {})
      })
    }
  }

  return { openMarkdown }
}
