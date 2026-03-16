import { ref, watch, onMounted, type Ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'

// Shared state — all consumers reflect the same values so a refresh()
// from any caller (e.g. VersionControl after a commit) updates BottomBar too.
const branch = ref<string | null>(null)
const isDirty = ref(false)
let watching = false

export function useGitStatus(): { branch: Ref<string | null>; isDirty: Ref<boolean>; refresh: () => Promise<void> } {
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

  // Only set up the project watcher once — subsequent calls just share state.
  if (!watching) {
    watching = true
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
  }

  onMounted(refresh)

  return { branch, isDirty, refresh }
}
