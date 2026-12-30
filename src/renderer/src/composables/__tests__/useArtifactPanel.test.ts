import { expect, it, vi } from 'vitest'

vi.mock('@renderer/stores/layout', () => ({
  dockviewApi: { value: null },
  useLayoutStore: vi.fn()
}))

import { artifactExists } from '../useArtifactPanel'

it('probes again after a miss, and remembers a hit', async () => {
  const artifactsGet = vi
    .fn()
    .mockRejectedValueOnce(new Error('No project is open.'))
    .mockResolvedValueOnce(null)
    .mockResolvedValue({ id: 'a' })
  vi.stubGlobal('window', { api: { artifactsGet } })
  vi.spyOn(console, 'warn').mockImplementation(() => {})

  expect(await artifactExists('a')).toBe(false)
  expect(await artifactExists('a')).toBe(false)
  expect(await artifactExists('a')).toBe(true)
  expect(await artifactExists('a')).toBe(true)
  expect(artifactsGet).toHaveBeenCalledTimes(3)
})
