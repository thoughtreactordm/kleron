import { describe, it, expect } from 'vitest'
import { parsePanelId, panelKind, widgetPanelId, isWidgetPanelId } from '../panelId'
import { PANEL_METADATA } from '../panels'

describe('widget panel ids (WS3-4)', () => {
  it('parses widget:<id>, carrying the widget id', () => {
    expect(parsePanelId('widget:todo')).toEqual({
      kind: 'widget',
      instanceId: 'widget:todo',
      widgetId: 'todo'
    })
  })

  it('does not treat a colon id as a numeric-suffix instance', () => {
    // A widget id may itself end in -<digits>; the colon form must survive it.
    expect(parsePanelId('widget:my-2')).toEqual({
      kind: 'widget',
      instanceId: 'widget:my-2',
      widgetId: 'my-2'
    })
  })

  it('round-trips through widgetPanelId / isWidgetPanelId', () => {
    expect(widgetPanelId('todo')).toBe('widget:todo')
    expect(isWidgetPanelId('widget:todo')).toBe(true)
    expect(isWidgetPanelId('editor')).toBe(false)
    expect(isWidgetPanelId('chat:abc')).toBe(false)
  })
})

describe('layout restore contract (referencesUnknownPanel)', () => {
  // referencesUnknownPanel (layout.ts) discards a saved layout when any panel
  // id's kind is missing from PANEL_METADATA. The generic `widget` host kind
  // must exist so a saved `widget:<id>` never wipes the layout.
  it('resolves a widget panel id to a known metadata kind', () => {
    expect(PANEL_METADATA[panelKind('widget:todo')]).toBeDefined()
  })

  it('marks the generic widget kind internal and multi-instance', () => {
    expect(PANEL_METADATA.widget.internal).toBe(true)
    expect(PANEL_METADATA.widget.multiInstance).toBe(true)
  })

  it('still reports a genuinely unknown kind as missing', () => {
    expect(PANEL_METADATA[panelKind('cmlab-3')]).toBeUndefined()
  })
})
