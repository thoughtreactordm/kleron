import { describe, expect, it } from 'vitest'
import { COMMAND_SEED, COMMAND_SHORTCUT_MAP } from '../commands'
import { SHORTCUT_DEFAULTS } from '../shortcuts'

describe('MCP settings command', () => {
  it('is available in the command palette with a shortcut', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'settings:open-mcp',
      label: 'Settings: Open Agent Bridge (MCP)',
      category: 'Panels',
      icon: 'i-lucide-plug'
    })
    expect(COMMAND_SHORTCUT_MAP['settings:open-mcp']).toBe('settings.openMcp')
    expect(SHORTCUT_DEFAULTS['settings.openMcp']).toBe('ctrl_k ctrl_m')
  })
})
