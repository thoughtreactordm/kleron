import { beforeEach, expect, it, vi } from 'vitest'

const toastAdd = vi.fn()
const copyToClipboard = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/clipboard', () => ({ copyToClipboard }))

import { openExternal } from '../openExternal'

beforeEach(() => {
  toastAdd.mockClear()
  vi.stubGlobal('useToast', () => ({ add: toastAdd }))
  vi.stubGlobal('window', { api: { openExternal: vi.fn().mockRejectedValue(new Error('no')) } })
})

it('says so when Copy link could not copy', async () => {
  copyToClipboard.mockResolvedValue(false)
  await openExternal('https://kleron.dev')
  toastAdd.mock.calls[0][0].actions[0].onClick()
  await vi.waitFor(() =>
    expect(toastAdd).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Copy link didn't work" })
    )
  )
})
