import { describe, expect, it } from 'vitest'
import { isPanelAvailable } from '../panels'
import { commandPanelId } from '../commands'

// ---------------------------------------------------------------------------
// WS24-2: a panel's feature flag gates it; the kind resolves from any id form.
// ---------------------------------------------------------------------------

const off =
  (...keys: string[]) =>
  (key: string): boolean =>
    !keys.includes(key)

describe('isPanelAvailable', () => {
  it('gates a plain id on its feature flag', () => {
    expect(isPanelAvailable('git', off('panels.enabled.git'))).toBe(false)
    expect(isPanelAvailable('git', off())).toBe(true)
    expect(isPanelAvailable('kanban', off('kanban.enabled'))).toBe(false)
  })

  it('resolves the kind of numbered and colon ids', () => {
    expect(isPanelAvailable('editor-2', off('panels.enabled.editor'))).toBe(false)
    expect(isPanelAvailable('artifact-3', off('artifacts.enabled'))).toBe(false)
    expect(isPanelAvailable('chat:conv-1', off('panels.enabled.git'))).toBe(true)
  })

  it('gates widget panels on the widget flag', () => {
    expect(isPanelAvailable('widget:todo', off('panels.enabled.widget'))).toBe(false)
    expect(isPanelAvailable('widget:todo', off())).toBe(true)
  })

  it('shares the Git flag with History', () => {
    expect(isPanelAvailable('history', off('panels.enabled.git'))).toBe(false)
  })

  it('never gates always-available panels or ids without metadata', () => {
    const allOff = (): boolean => false
    for (const id of ['chat', 'explorer', 'prose', 'settings', 'checks', 'timer-abc']) {
      expect(isPanelAvailable(id, allOff), id).toBe(true)
    }
  })
})

describe('commandPanelId', () => {
  it('maps view and focus commands to their panel', () => {
    expect(commandPanelId('view:git')).toBe('git')
    expect(commandPanelId('view:checks')).toBe('checks')
    expect(commandPanelId('panel:focus-kanban')).toBe('kanban')
    expect(commandPanelId('panel:focus-checks')).toBe('checks')
  })

  it('ignores commands that do not open a panel', () => {
    expect(commandPanelId('view:zoomIn')).toBeNull()
    expect(commandPanelId('view:commandPalette')).toBeNull()
    expect(commandPanelId('panel:add-to-group')).toBeNull()
    // Per-widget open commands hide with widget panels.
    expect(commandPanelId('panel:open-widget-hackernews')).toBe('widget')
  })
})
