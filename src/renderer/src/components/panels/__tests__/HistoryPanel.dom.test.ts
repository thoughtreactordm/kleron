import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import type { RawGraphCommit } from '@shared/gitGraph'
import HistoryPanel from '@renderer/components/panels/HistoryPanel.vue'
import { useAppStore } from '@renderer/stores/app'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const COMMIT = {
  hash: 'abc1234',
  parents: [],
  subject: 'first commit',
  author: 'A',
  date: '2026-12-01T00:00:00Z',
  refs: [{ type: 'branch', name: 'main' }]
} as unknown as RawGraphCommit

describe('HistoryPanel', () => {
  let wrapper: VueWrapper
  let api: Record<string, unknown>
  let loads: { resolve: (list: RawGraphCommit[]) => void; reject: (e: Error) => void }[]

  beforeEach(async () => {
    loads = []
    api = stubWindowApi({
      gitGraphLog: vi.fn(() => new Promise((resolve, reject) => loads.push({ resolve, reject }))),
      gitStatus: vi.fn(async () => ({ ok: false, failure: { kind: 'no-active-repo' } }))
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    const app = useAppStore()
    app.currentProject = { name: 'a', path: '/a' } as typeof app.currentProject
    ;({ wrapper } = mountInApp(HistoryPanel, { pinia }))
    await settle()
  })
  afterEach(() => wrapper.unmount())

  it('runs a reload asked for during a load that then fails', async () => {
    const local = wrapper.findAll('[role="tab"]').find((tab) => tab.text() === 'Local')!
    await local.trigger('mousedown')
    loads[0].reject(new Error('not a git repository'))
    await settle()
    expect(api.gitGraphLog).toHaveBeenCalledTimes(2)

    loads[1].resolve([COMMIT])
    await settle()
    expect(wrapper.text()).toContain('1 commits')
    expect(wrapper.text()).not.toContain('Could not read history')
  })
})
