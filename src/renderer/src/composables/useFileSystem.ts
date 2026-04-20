import { ref, type Ref } from 'vue'
import type { FileNode } from '@renderer/types'

export function useFileSystem(): {
  readDirectory: (dirPath: string) => Promise<FileNode[]>
  loading: Ref<boolean>
  error: Ref<string | null>
} {
  const loading = ref(false)
  const error = ref<string | null>(null)

  const readDirectory = async (dirPath: string): Promise<FileNode[]> => {
    loading.value = true
    error.value = null
    try {
      return (await window.api.readDirectory(dirPath)) as FileNode[]
    } catch (e) {
      error.value = String(e)
      return []
    } finally {
      loading.value = false
    }
  }

  return { readDirectory, loading, error }
}
