import { describe, expect, it } from 'vitest'
import { COMMAND_SEED, COMMAND_SHORTCUT_MAP } from '../commands'
import { SHORTCUT_DEFAULTS } from '../shortcuts'

describe('MCP Marketplace command', () => {
  it('is available in the command palette with a shortcut', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'settings:open-mcp-marketplace',
      label: 'Settings: Open MCP Marketplace',
      category: 'Panels',
      icon: 'i-lucide-store'
    })
    expect(COMMAND_SHORTCUT_MAP['settings:open-mcp-marketplace']).toBe(
      'settings.openMcpMarketplace'
    )
    expect(SHORTCUT_DEFAULTS['settings.openMcpMarketplace']).toBe('ctrl_k ctrl_m')
  })
})
