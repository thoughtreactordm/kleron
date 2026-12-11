import { describe, expect, it } from 'vitest'
import { COMMAND_SEED, COMMAND_SHORTCUT_MAP } from '../commands'
import { SHORTCUT_DEFAULTS, getDefaultShortcut, type ShortcutAction } from '../shortcuts'

describe('layout toggle-mode command', () => {
  it('exposes a palette command mapped to a conflict-free shortcut', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'layout:toggle-mode',
      label: 'Toggle Editor Mode',
      category: 'Layout',
      icon: 'i-lucide-layout-panel-left'
    })
    expect(COMMAND_SHORTCUT_MAP['layout:toggle-mode']).toBe('layout.toggleMode')
    expect(getDefaultShortcut('layout.toggleMode', 'linux')).toBe('ctrl_alt_shift_m')
    const allActions = Object.keys(SHORTCUT_DEFAULTS) as ShortcutAction[]
    expect(
      allActions.filter((a) => getDefaultShortcut(a, 'linux') === 'ctrl_alt_shift_m')
    ).toHaveLength(1)
  })
})
