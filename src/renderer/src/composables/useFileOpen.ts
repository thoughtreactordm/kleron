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
export function useFileOpen() {
  const router = useRouter()
  const codeStore = useCodeStore()
  const reviewStore = useReviewStore()
  const { openDoc } = useSpecFiles()

  async function openFile(filepath: string): Promise<void> {
    const ext = filepath.split('.').pop()?.toLowerCase() ?? ''

    if (ext === 'md') {
      await openDoc(filepath)
      router.push('/')
      return
    }

    if (reviewStore.hasDiff(filepath)) {
      const tab = reviewStore.tabs.find((t) => t.filepath === filepath)!
      reviewStore.setActive(tab.id)
      router.push('/review')
      return
    }

    const content = await window.api.fsReadFile(filepath)
    const language = languageFromExt(filepath)
    codeStore.openFile(filepath, content, language)
    router.push('/code')
  }

  return { openFile }
}
