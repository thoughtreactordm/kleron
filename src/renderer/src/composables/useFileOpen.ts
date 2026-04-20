import { useCodeStore } from '@renderer/stores/code'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useMarkdownPanel } from '@renderer/composables/useMarkdownPanel'
import { languageFromExt } from '@renderer/utils/languageFromExt'

export interface OpenFileOptions {
  preview?: boolean
  reveal?: { line: number; column: number }
}

export function useFileOpen(): {
  openFile: (filepath: string, options?: OpenFileOptions) => Promise<void>
} {
  const codeStore = useCodeStore()
  const reviewStore = useReviewStore()
  const { openFile: openMarkdown } = useMarkdownPanel()

  async function openFile(filepath: string, options?: OpenFileOptions): Promise<void> {
    const ext = filepath.split('.').pop()?.toLowerCase() ?? ''

    if (ext === 'md') {
      await openMarkdown(filepath)
      return
    }

    const reviewTab = reviewStore.findTabByPath(filepath)
    if (reviewTab) {
      reviewStore.setActive(reviewTab.id)
      return
    }

    const content = await window.api.fsReadFile(filepath)
    const language = languageFromExt(filepath)
    codeStore.openFile(filepath, content, language, options)
  }

  return { openFile }
}
