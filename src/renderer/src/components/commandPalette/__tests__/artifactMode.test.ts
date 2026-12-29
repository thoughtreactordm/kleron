import { expect, it, vi } from 'vitest'
import type { PaletteContext } from '../types'

vi.mock('@renderer/composables/useArtifactPanel', () => ({ useArtifactPanel: () => ({}) }))

import { useArtifactMode } from '../artifactMode'

it('gives a markdown artifact the text file icon', async () => {
  const meta = { id: 'a', title: 'Notes', type: 'markdown', updated: '2026-12-01', versions: [] }
  vi.stubGlobal('window', { api: { artifactsList: async () => [meta] } })
  const ctx = { projectPath: () => '/proj' } as PaletteContext
  const [group] = await useArtifactMode(ctx).search('notes')
  expect(group.items?.[0].icon).toBe('i-tabler-file-text')
})
