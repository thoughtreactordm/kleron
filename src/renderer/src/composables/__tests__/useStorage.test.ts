import { expect, it, vi } from 'vitest'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))

import { useStorage } from '../useStorage'

it('says why a chat history could not be read, without the IPC wrapper', async () => {
  const error = new Error("Error invoking remote method 'storage:chatDetail': Error: Bad file.")
  vi.stubGlobal('window', { api: { storageChatDetail: vi.fn(() => Promise.reject(error)) } })
  await useStorage().loadDetail('abc')
  expect(notifyError.mock.calls[0][0].description).toBe(
    'Bad file. The database may be damaged or in use by another Kleron.'
  )
})
