import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { useAppStore } from '@renderer/stores/app'
import type { Project } from '@renderer/types'
import AttachPicker from '../AttachPicker.vue'

describe('AttachPicker', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    wrapper?.unmount()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  async function openPicker(api: Record<string, unknown>): Promise<void> {
    stubWindowApi({
      fsListAllFiles: async () => [],
      fsRecentFiles: async () => [],
      artifactsList: async () => [],
      kanbanGetBoard: async () => ({ board: { columns: [] }, cards: [] }),
      ...api
    })
    ;({ wrapper } = mountInApp(AttachPicker, { props: { conversationId: 'conv-1' } }))
    useAppStore().currentProject = { name: 'proj', path: '/proj' } as Project
    await wrapper.find('button').trigger('click')
    await settle(8)
  }

  const fails = async (): Promise<never> => {
    throw new Error('nope')
  }

  it('reports nothing when every source lists', async () => {
    await openPicker({})
    expect(document.body.textContent).toContain('0 files')
  })

  it.each(['fsRecentFiles', 'kanbanGetBoard'])('says so when %s fails', async (method) => {
    await openPicker({ [method]: fails })
    expect(document.body.textContent).toContain('Some sources could not be listed')
  })
})
