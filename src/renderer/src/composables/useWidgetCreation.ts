import WidgetCreateModal from '@renderer/components/widgets/WidgetCreateModal.vue'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { dockviewApi, useLayoutStore } from '@renderer/stores/layout'
import { panelKind } from '@shared/panelId'
import { useWidgetStore } from '@renderer/stores/widgets'
import { isProjectWidgetId } from '@shared/widgets'
import type {
  WidgetScaffoldResult,
  WidgetScaffoldScope,
  WidgetTemplateId
} from '@shared/widgetScaffold'
import { readInspectorParams, type InspectorView } from './useInspectorPanel'

export interface WidgetCreationOptions {
  /** Make this HTML artifact a widget (§4.6 item 1). */
  artifact?: { id: string; title: string; version?: number }
  template?: WidgetTemplateId
  typeId?: string
  /** "Customize view": ejecting an inspector's view. */
  customize?: boolean
  name?: string
  scope?: WidgetScaffoldScope
  /** Defaults to the space on screen. */
  spaceId?: string
  /** Open the new widget's panel next to this one (an inspector it was ejected from). */
  beside?: string
}

/** The template that best matches an inspector view, for "Customize view". */
export function templateForView(view: InspectorView | undefined): WidgetTemplateId {
  if (view === 'timeline') return 'timeline'
  if (view === 'tree') return 'graph'
  return 'table'
}

/**
 * The "New widget" flow (WS3-22): the modal drafts and creates the widget,
 * then this turns it on, opens its panel and offers its source for editing.
 * Shared by the artifact panel's "Make this a widget", the inspector's
 * "Customize view" and the `widgets:new` / `inspector:customize-view` commands.
 */
export function useWidgetCreation(): {
  startWidgetCreation: (options?: WidgetCreationOptions) => Promise<void>
  customizeInspectorView: () => void
  newWidget: () => void
} {
  const overlay = useOverlay()
  const toast = useToast()

  async function startWidgetCreation(options: WidgetCreationOptions = {}): Promise<void> {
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

  /**
   * "Customize view" from the palette or a shortcut: eject the focused
   * inspector, else the first one open on a type. With none, it's "New widget…".
   */
  function customizeInspectorView(): void {
    if (!useLayoutStore().guardPanel('widget')) return
    const api = dockviewApi.value
    const inspectors = (api?.panels ?? []).filter((p) => panelKind(p.id) === 'inspector')
    const active = api?.activePanel
    const panel =
      (active && panelKind(active.id) === 'inspector' ? active : undefined) ??
      inspectors.find((p) => readInspectorParams(p.params).typeId)
    const params = panel ? readInspectorParams(panel.params) : undefined
    void startWidgetCreation({
      template: templateForView(params?.view === 'form' ? 'table' : params?.view),
      typeId: params?.typeId,
      customize: true,
      scope: 'project',
      beside: panel?.id
    })
  }

  /** "New widget…": start from a template. */
  function newWidget(): void {
    if (!useLayoutStore().guardPanel('widget')) return
    void startWidgetCreation()
  }

  return { startWidgetCreation, customizeInspectorView, newWidget }
}
