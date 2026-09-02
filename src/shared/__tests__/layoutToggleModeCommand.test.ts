import { describe, expect, it } from 'vitest'
import { COMMAND_SEED, COMMAND_SHORTCUT_MAP } from '../commands'
import { SHORTCUT_DEFAULTS } from '../shortcuts'

describe('layout toggle-mode command', () => {
  it('exposes a palette command mapped to a conflict-free shortcut', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'layout:toggle-mode',
      label: 'Toggle Editor Mode',
      category: 'Layout',
      icon: 'i-lucide-layout-panel-left'
    })
    expect(COMMAND_SHORTCUT_MAP['layout:toggle-mode']).toBe('layout.toggleMode')
    expect(SHORTCUT_DEFAULTS['layout.toggleMode']).toBe('ctrl_alt_shift_m')
    expect(Object.values(SHORTCUT_DEFAULTS).filter((v) => v === 'ctrl_alt_shift_m')).toHaveLength(1)
  })
})
