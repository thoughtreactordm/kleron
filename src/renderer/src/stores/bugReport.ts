import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { BugReportBundle, BugReportErrorContext } from '@shared/bugReport'
import { panelKind } from '@shared/panelId'
import { atHub } from '@renderer/composables/hubState'
import { useAppStore } from './app'
import { useLayoutStore } from './layout'
import { useWorkspaceStore } from './workspace'
import { notifyError } from '@renderer/utils/notifyError'
import { toPlain } from '@renderer/utils/plainCopy'

export const useBugReportStore = defineStore('bugReport', () => {
  const isOpen = ref(false)
  const loading = ref(false)
  const bundle = ref<BugReportBundle | null>(null)
  const captureError = ref<string | null>(null)
  const initialError = ref<BugReportErrorContext | undefined>(undefined)

  let captureNonce = 0

  function collectWorkspacePaths(): string[] {
    const paths = new Set<string>()
    const appStore = useAppStore()
    const workspaceStore = useWorkspaceStore()
    if (appStore.currentProject?.path) paths.add(appStore.currentProject.path)
    for (const folder of workspaceStore.folders) {
      if (folder.path) paths.add(folder.path)
    }
    return [...paths]
  }

  function resolveActivePanel(): string | undefined {
    if (atHub.value) return 'hub'
    const layoutStore = useLayoutStore()
    if (!layoutStore.activePanelId) return undefined
    return panelKind(layoutStore.activePanelId)
  }

  async function capture(error?: BugReportErrorContext): Promise<void> {
    const nonce = ++captureNonce
    loading.value = true
    captureError.value = null
    try {
      const captured = await window.api.diagCaptureBugReport({
        activePanel: resolveActivePanel(),
        workspacePaths: collectWorkspacePaths(),
        error: toPlain(error)
      })
      if (nonce !== captureNonce) return
      bundle.value = captured
    } catch (err) {
      if (nonce !== captureNonce) return
      captureError.value = err instanceof Error ? err.message : String(err)
      notifyError({
        title: "Couldn't capture diagnostics",
        error: err,
        reportable: false
      })
    } finally {
      if (nonce === captureNonce) loading.value = false
    }
  }

  function open(error?: BugReportErrorContext): void {
    initialError.value = error
    bundle.value = null
    isOpen.value = true
    void capture(error)
  }

  function close(): void {
    isOpen.value = false
  }

  function recapture(): void {
    void capture(initialError.value)
  }

  return {
    isOpen,
    loading,
    bundle,
    captureError,
    initialError,
    open,
    close,
    recapture
  }
})
