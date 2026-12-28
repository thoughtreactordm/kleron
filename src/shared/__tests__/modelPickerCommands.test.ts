import { describe, expect, it } from 'vitest'
import { COMMAND_SEED } from '../commands'

describe('Model picker palette commands (WS58-4)', () => {
  it('seeds Models: Manage Visible Brands and Models: Clear Recent Models', () => {
    expect(COMMAND_SEED).toContainEqual({
      id: 'models:manage-visible-brands',
      label: 'Models: Manage Visible Brands',
      category: 'Agent',
      icon: 'i-tabler-adjustments-horizontal'
    })
    expect(COMMAND_SEED).toContainEqual({
      id: 'models:clear-recent',
      label: 'Models: Clear Recent Models',
      category: 'Agent',
      icon: 'i-tabler-history'
    })
  })
})
