import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ notifyError: vi.fn(), openSettingsAt: vi.fn() }))
vi.mock('@renderer/utils/notifyError', () => ({ notifyError: h.notifyError }))
vi.mock('@renderer/composables/openSettingsAt', () => ({ openSettingsAt: h.openSettingsAt }))

import { openFileExternally } from '../openFileExternally'

const editorOpenExternal = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { api: { editorOpenExternal } })
})

describe('openFileExternally', () => {
  it('reports a failure the main process returns, with a way to the setting', async () => {
    editorOpenExternal.mockResolvedValue({ ok: false, error: 'External editor "nope" failed' })
    await openFileExternally('/repo/a.ts', "Couldn't open a.ts externally")

    expect(h.notifyError).toHaveBeenCalledTimes(1)
    const toast = h.notifyError.mock.calls[0][0]
    expect(toast.title).toBe("Couldn't open a.ts externally")
    expect(toast.error.message).toBe('External editor "nope" failed')
    toast.actions[0].onClick()
    expect(h.openSettingsAt).toHaveBeenCalledWith({ query: 'editor.externalCommand' })
  })

  it('stays quiet when the file opened', async () => {
    editorOpenExternal.mockResolvedValue({ ok: true })
    await openFileExternally('/repo/a.ts', 'unused')
    expect(h.notifyError).not.toHaveBeenCalled()
  })
})
