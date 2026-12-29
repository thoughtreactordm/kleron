import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: {}, session: {}, shell: {} }))
vi.mock('../SettingsService', () => ({ settingsService: { get: () => undefined } }))
vi.mock('../../preview/PreviewSessionManager', () => ({ getPreviewSessionManager: vi.fn() }))

import { ArtifactViewService } from './ArtifactViewService'

describe('ArtifactViewService', () => {
  it('rejects only to its caller when an artifact cannot be opened', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      await expect(new ArtifactViewService().open('gone')).rejects.toThrow('no longer exists')
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})
