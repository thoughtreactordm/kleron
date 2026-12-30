import { PANEL_METADATA } from '@shared/panels'
import { panelKind } from '@shared/panelId'
import { normalizeBlueprintLayoutPreset } from '@shared/blueprints'
import { useAppStore } from '@renderer/stores/app'
import { dockviewApi, useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import type { SaveBlueprintModalResult } from '@renderer/components/spaces/SaveBlueprintModal.vue'

function collectOpenPanelTitles(): string[] {
  const api = dockviewApi.value
  if (!api) return ['Explorer', 'Editor']
  const seen = new Set<string>()
  const titles: string[] = []
  for (const panel of api.panels) {
    const kind = panelKind(panel.id)
    if (kind === 'chat' || kind === 'settings') continue
    const title = PANEL_METADATA[kind]?.title
    if (!title || seen.has(title)) continue
    seen.add(title)
    titles.push(title)
  }
  return titles.length > 0 ? titles : ['Explorer', 'Editor']
}

/**
 * Opens the Save Space as Blueprint modal for the active space, persists the resulting custom
 * Blueprint via IPC, and reports success or errors via toast.
 */
export async function saveCurrentSpaceAsBlueprint(): Promise<void> {
  const appStore = useAppStore()
  const project = appStore.currentProject
  if (!project) {
    useToast().add({
      title: 'No space open',
      description: 'Open a space before saving it as a Blueprint.',
      color: 'warning',
      icon: 'i-tabler-alert-triangle'
    })
    return
  }

  const layoutStore = useLayoutStore()
  const layoutPreset = normalizeBlueprintLayoutPreset(layoutStore.activePreset) ?? 'Standard'
  const panels = collectOpenPanelTitles()
  const sourceSpace = project.name

  const { default: SaveBlueprintModal } =
    await import('@renderer/components/spaces/SaveBlueprintModal.vue')
  const overlay = useOverlay()
  const modal = overlay.create(SaveBlueprintModal, {
    props: {
      initialName: `${sourceSpace} Blueprint`,
      initialTagline: `Saved from ${sourceSpace}`,
      initialIcon: 'i-tabler-bookmark',
      layoutPreset,
      panels,
      sourceSpace
    }
  })

  const result = (await modal.open().result) as SaveBlueprintModalResult | null | undefined
  if (!result) return

  try {
    const reply = await window.api.blueprintSaveFromSpace({
      name: result.name,
      tagline: result.tagline,
      icon: result.icon,
      category: result.category,
      setupPlaybook: result.setupPlaybook,
      layoutPreset,
      panels,
      spacePath: project.path,
      sourceSpace
    })
    if (!reply.ok) {
      notifyError({
        title: "Couldn't save space as Blueprint",
        description: reply.error,
        reportable: false
      })
      return
    }
    useToast().add({
      title: 'Blueprint saved',
      description: `${reply.blueprint.name} saved to ~/.kleron/blueprints/${reply.blueprint.id}.json`,
      color: 'success',
      icon: 'i-tabler-bookmark-plus'
    })
  } catch (error) {
    notifyError({
      title: "Couldn't save space as Blueprint",
      error
    })
  }
}
