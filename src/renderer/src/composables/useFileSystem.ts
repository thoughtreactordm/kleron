import { ref } from 'vue'
import type { FileNode } from '@renderer/types'

export function useFileSystem() {
  const loading = ref(false)
  const error = ref<string | null>(null)

  const readDirectory = async (dirPath: string): Promise<FileNode[]> => {
    loading.value = true
    error.value = null
    try {
      return await window.api.readDirectory(dirPath)
    } catch (e) {
      error.value = String(e)
      return []
    } finally {
      loading.value = false
    }
  }

  return { readDirectory, loading, error }
}
