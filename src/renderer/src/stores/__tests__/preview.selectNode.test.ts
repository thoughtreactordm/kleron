import { createPinia, setActivePinia } from 'pinia'
import { expect, it, vi } from 'vitest'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))

import { usePreviewStore } from '../preview'

it('reports a pick whose element could not be inspected', async () => {
  setActivePinia(createPinia())
  const store = usePreviewStore()
  store.activeSessionId = 's1'
  store.pickerActive = true
  store.setBridge({
    enterPickerMode: async () => {},
    exitPickerMode: async () => {},
    inspectNode: async () => {
      throw new Error('No node with given id')
    },
    resolveBySource: async () => ({ ok: false, reason: 'not_found' })
  })

  await store.selectNode(7)

  expect(store.pickerActive).toBe(false)
  expect(notifyError).toHaveBeenCalledOnce()
})
