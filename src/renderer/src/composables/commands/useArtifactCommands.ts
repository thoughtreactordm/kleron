import { useCommandRegistry } from '../useCommandRegistry'
import { getArtifactEntry, useArtifactPanel } from '../useArtifactPanel'
import { requestArtifactRefine } from '../useArtifactRefine'
import { dockviewApi } from '@renderer/stores/layout'
import { useAppStore } from '@renderer/stores/app'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { notifyError } from '@renderer/utils/notifyError'

/**
 * Wire the palette-only Artifact commands (WS14-3). Artifact panels are
 * normally opened by an agent publishing one, so these are the manual escape
 * hatches: reopen the newest artifact, and clear the panels away in bulk.
 */
export function useArtifactCommands(): void {
  const appStore = useAppStore()
  const { openLatestArtifact } = useArtifactPanel()
  const palette = useCommandPaletteStore()
  const toast = useToast()
  const { registerAction } = useCommandRegistry()

  registerAction('palette:artifact', () => {
    palette.open('artifact')
  })

  registerAction('artifact:open-latest', () => {
    if (!appStore.currentProject) {
      toast.add({
        title: 'No project open',
        color: 'warning',
        icon: 'i-tabler-alert-triangle'
      })
      return
    }
    openLatestArtifact().then(
      (opened) => {
        if (!opened) {
          toast.add({
            title: 'No artifacts yet',
            description: 'Ask an agent to create one and it will open here.',
            color: 'neutral',
            icon: 'i-tabler-category'
          })
        }
      },
      (error: unknown) => notifyError({ title: "Couldn't open the latest artifact", error })
    )
  })

  // The dialog itself lives in the panel — the palette only has to say which
  // one, preferring whatever artifact is already in front of the user.
  registerAction('artifact:refine', () => {
    const api = dockviewApi.value
    if (!api) return

    const bound = (id: string): boolean =>
      id.startsWith('artifact-') && !!getArtifactEntry(id)?.meta
    const active = api.activePanel
    const panel = active && bound(active.id) ? active : api.panels.find((p) => bound(p.id))

    if (!panel) {
      toast.add({
        title: 'No artifact open',
        description: 'Open one first — refining works on the artifact in front of you.',
        color: 'neutral',
        icon: 'i-tabler-category'
      })
      return
    }

    panel.api.setActive()
    requestArtifactRefine(panel.id)
  })

  registerAction('artifact:close-all', () => {
    const api = dockviewApi.value
    if (!api) return
    for (const panel of api.panels.filter((p) => p.id.startsWith('artifact-'))) {
      api.removePanel(panel)
    }
  })
}
