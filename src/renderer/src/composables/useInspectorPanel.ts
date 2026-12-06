// =============================================================================
// Inspector panels (WS3-16, spec-widget-sdk-inspectors §4.2, W7)
// =============================================================================
// An inspector is a `multiInstance` panel whose Dockview params say what it
// shows: `{ typeId, recordId?, view }`. The params are the whole state, so they
// persist in the layout snapshot and survive a pop-out. Every programmatic open
// goes through `layout.addInstancePanel`, which places it with `resolvePosition`.
// =============================================================================

import { dockviewApi, useLayoutStore } from '@renderer/stores/layout'
import { panelKind } from '@shared/panelId'

export type InspectorView = 'table' | 'form' | 'tree' | 'timeline'

const LIST_VIEWS: InspectorView[] = ['table', 'tree', 'timeline']

export interface InspectorParams {
  /** Unset: the panel shows the type picker. */
  typeId?: string
  /** The record the form shows; also the table's selected row. */
  recordId?: string
  view: InspectorView
}

/** Read an inspector's params, tolerating a snapshot from an older build. */
export function readInspectorParams(raw: Record<string, unknown> | undefined): InspectorParams {
  const typeId = typeof raw?.typeId === 'string' && raw.typeId ? raw.typeId : undefined
  const recordId = typeof raw?.recordId === 'string' && raw.recordId ? raw.recordId : undefined
  const view: InspectorView =
    raw?.view === 'form'
      ? recordId
        ? 'form'
        : 'table'
      : LIST_VIEWS.includes(raw?.view as InspectorView)
        ? (raw?.view as InspectorView)
        : 'table'
  return { typeId, recordId, view }
}

/** The tab title for an inspector on a type. */
export function inspectorTitle(typeLabel: string | undefined): string {
  return typeLabel ? `${typeLabel} · Inspector` : 'Inspector'
}

/**
 * Open an inspector, or focus one already showing the same thing. Returns the
 * panel id, or '' when the panel can't open (no dock, or inspectors are off,
 * which the layout store already reports).
 */
export function openInspector(target: Partial<InspectorParams> & { typeLabel?: string }): string {
  const api = dockviewApi.value
  if (!api) return ''
  const params = readInspectorParams(target as Record<string, unknown>)

  if (params.typeId) {
    const existing = api.panels.find((p) => {
      if (panelKind(p.id) !== 'inspector') return false
      const open = readInspectorParams(p.params as Record<string, unknown> | undefined)
      return (
        open.typeId === params.typeId &&
        open.view === params.view &&
        (params.view !== 'form' || open.recordId === params.recordId)
      )
    })
    if (existing) {
      if (params.recordId && params.recordId !== readInspectorParams(existing.params).recordId) {
        existing.api.updateParameters({ ...(existing.params ?? {}), recordId: params.recordId })
      }
      existing.api.setActive()
      return existing.id
    }
  }

  const id = useLayoutStore().addInstancePanel('inspector', {
    extraParams: { ...params },
    direction: 'right',
    title: inspectorTitle(target.typeLabel)
  })
  if (id) api.getPanel(id)?.api.setActive()
  return id
}
