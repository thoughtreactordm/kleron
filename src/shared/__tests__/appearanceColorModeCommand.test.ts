import { describe, expect, it } from 'vitest'
import { COMMAND_SEED, COMMAND_SHORTCUT_MAP } from '../commands'
import { getDefaultShortcut } from '../shortcuts'

describe('appearance color mode commands', () => {
  it('exposes light, dark, system, and toggle in the command palette', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'appearance:light',
      label: 'Appearance: Light Mode',
      category: 'General',
      icon: 'i-tabler-sun'
    })
    expect(COMMAND_SEED).toContainEqual({
      id: 'appearance:dark',
      label: 'Appearance: Dark Mode',
      category: 'General',
      icon: 'i-tabler-moon'
    })
    expect(COMMAND_SEED).toContainEqual({
      id: 'appearance:system',
      label: 'Appearance: System Mode',
      category: 'General',
      icon: 'i-tabler-device-desktop'
    })
    expect(COMMAND_SEED).toContainEqual({
      id: 'appearance:toggle',
      label: 'Appearance: Toggle Light/Dark',
      category: 'General',
      icon: 'i-tabler-sun-moon'
    })
    expect(COMMAND_SEED).toContainEqual({
      id: 'settings:open-appearance',
      label: 'Settings: Open Appearance',
      category: 'Panels',
      icon: 'i-tabler-palette'
    })
    expect(COMMAND_SEED).toContainEqual({
      id: 'theme:open-editor',
      label: 'Theme: Open Theme Editor',
      category: 'General',
      icon: 'i-tabler-palette',
      aliases: ['customize theme', 'theme tokens', 'theme studio', 'appearance']
    })
  })

  it('binds the toggle command to a rebindable shortcut action', () => {
    expect(COMMAND_SHORTCUT_MAP['appearance:toggle']).toBe('appearance.toggleColorMode')
    expect(getDefaultShortcut('appearance.toggleColorMode', 'linux')).toBe('')
    expect(getDefaultShortcut('appearance.toggleColorMode', 'darwin')).toBe('')
  })
})
