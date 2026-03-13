import { ref, watch, onMounted } from 'vue'
import { useAppStore } from '@renderer/stores/app'

export function useGitStatus() {
  const branch = ref<string | null>(null)
  const isDirty = ref(false)

  const appStore = useAppStore()

  async function refresh(): Promise<void> {
    if (!appStore.currentProject) {
      branch.value = null
      isDirty.value = false
      return
    }
    try {
      const status = await window.api.gitStatus()
      branch.value = status.branch
      isDirty.value = status.isDirty
    } catch {
      branch.value = null
      isDirty.value = false
    }
  }

  watch(
    () => appStore.currentProject,
    (project) => {
      if (project) {
        refresh()
      } else {
        branch.value = null
        isDirty.value = false
      }
    },
    { immediate: true }
  )

  onMounted(refresh)

  return { branch, isDirty, refresh }
}
