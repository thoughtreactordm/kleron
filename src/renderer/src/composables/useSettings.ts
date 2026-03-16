import { ref, type Ref } from 'vue'

// Module-level reactive state shared across all composable instances
const reopenLastProject: Ref<boolean> = ref(true)
const skipDeleteConfirm: Ref<boolean> = ref(false)
let loaded = false

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useSettings() {
  async function load(): Promise<void> {
    if (loaded) return
    loaded = true
    reopenLastProject.value = (await window.api.storeGet('settings.reopenLastProject')) !== false
    skipDeleteConfirm.value = (await window.api.storeGet('settings.skipDeleteConfirm')) === true
  }

  async function setReopenLastProject(val: boolean): Promise<void> {
    reopenLastProject.value = val
    await window.api.storeSet('settings.reopenLastProject', val)
  }

  async function setSkipDeleteConfirm(val: boolean): Promise<void> {
    skipDeleteConfirm.value = val
    await window.api.storeSet('settings.skipDeleteConfirm', val)
  }

  return { reopenLastProject, skipDeleteConfirm, load, setReopenLastProject, setSkipDeleteConfirm }
}
