import WidgetCreateModal from '@renderer/components/widgets/WidgetCreateModal.vue'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWidgetStore } from '@renderer/stores/widgets'
import { isProjectWidgetId } from '@shared/widgets'
import type { WidgetScaffoldResult, WidgetScaffoldScope } from '@shared/widgetScaffold'

export interface WidgetCreationOptions {
  /** The HTML artifact to make a widget (§4.6 item 1). */
  artifact: { id: string; title: string; version?: number }
  name?: string
  scope?: WidgetScaffoldScope
  /** Defaults to the space on screen. */
  spaceId?: string
  /** Open the new widget's panel next to this one. */
  beside?: string
}

/**
 * "Make this a widget" (WS3-22): the modal drafts and creates the widget,
 * then this turns it on, opens its panel and offers its source for editing.
 */
export function useWidgetCreation(): {
  startWidgetCreation: (options: WidgetCreationOptions) => Promise<void>
} {
  const overlay = useOverlay()
  const toast = useToast()

  async function startWidgetCreation(options: WidgetCreationOptions): Promise<void> {
    const { beside, ...props } = options
    const result = (await overlay
      .create(WidgetCreateModal, {
        destroyOnClose: true,
        props: { ...props, spaceId: props.spaceId ?? shownSpaceId.value ?? undefined }
      })
      .open()) as WidgetScaffoldResult | null | undefined
    if (!result) return
    await opened(result, beside)
  }

  async function opened(result: WidgetScaffoldResult, beside?: string): Promise<void> {
    const widgetStore = useWidgetStore()
    await widgetStore.syncExternalWidgets()
    widgetStore.toggleWidget(result.widgetId, true)
    const panelId = useLayoutStore().openWidgetPanel(result.widgetId, { beside })
    const edit = {
      label: 'Edit source',
      icon: 'i-lucide-file-code',
      onClick: () => void useEditorPanel().openFile(result.editPath)
    }
    toast.add({
      title: panelId ? 'Widget created' : 'Widget created, but its panel could not open',
      description: [
        isProjectWidgetId(result.widgetId)
          ? 'After you edit its files, Kleron asks you to trust it again before the change runs.'
          : 'After you edit its files, reload the widget to see the change.',
        ...result.warnings
      ].join(' '),
      icon: 'i-lucide-puzzle',
      color: result.warnings.length ? 'warning' : 'success',
      actions: [edit]
    })
  }

  return { startWidgetCreation }
}
