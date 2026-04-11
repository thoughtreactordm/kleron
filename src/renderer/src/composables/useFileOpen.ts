import { useRouter } from 'vue-router'
import { useCodeStore } from '@renderer/stores/code'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useSpecFiles } from '@renderer/composables/useSpecFiles'
import { languageFromExt } from '@renderer/utils/languageFromExt'

/**
 * Central file open routing per Phase 2 orchestration:
 * - .md → Spec view
 * - file with pending diff → Review view (WS-4)
 * - otherwise → Code view (new CodeTab)
 */
export interface OpenFileOptions {
  preview?: boolean
  /**
   * Optional 1-based (line, column) to reveal in the editor after opening.
   * When Monaco is already mounted for the tab, the reveal is applied
   * immediately; otherwise it is stashed on the tab and consumed on mount.
   */
  reveal?: { line: number; column: number }
}

export function useFileOpen(): {
  openFile: (filepath: string, options?: OpenFileOptions) => Promise<void>
} {
  const router = useRouter()
  const codeStore = useCodeStore()
  const reviewStore = useReviewStore()
  const { openDoc } = useSpecFiles()

  async function openFile(filepath: string, options?: OpenFileOptions): Promise<void> {
    const ext = filepath.split('.').pop()?.toLowerCase() ?? ''

    if (ext === 'md') {
      await openDoc(filepath)
      router.push('/')
      return
    }

    const reviewTab = reviewStore.findTabByPath(filepath)
    if (reviewTab) {
      reviewStore.setActive(reviewTab.id)
      router.push('/review')
      return
    }

    const content = await window.api.fsReadFile(filepath)
    const language = languageFromExt(filepath)
    codeStore.openFile(filepath, content, language, options)
    // Force CODE view open (WS-C disclosure card acceptance: "forces CODE
    // view open"). Source jump is explicit user intent; consistent with
    // Phase 2.x navigation behaviors.
    router.push('/code')
  }

  return { openFile }
}
