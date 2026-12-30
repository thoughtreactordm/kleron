import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ContextMenuItem } from '@nuxt/ui'
import type { VueWrapper } from '@vue/test-utils'
import type { RawGraphCommit } from '@shared/gitGraph'
import HistoryPanel from '@renderer/components/panels/HistoryPanel.vue'
import { runCheckout } from '@renderer/composables/commands/useGitCommands'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

vi.mock('@renderer/composables/commands/useGitCommands', () => ({ runCheckout: vi.fn() }))
// happy-dom has no layout, so the real virtualizer would mount no rows.
vi.mock('@tanstack/vue-virtual', () => ({
  useVirtualizer: () => ({ value: { getVirtualItems: () => [{ index: 0, start: 0 }] } })
}))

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
    await vi.waitFor(() => expect(api.gitGraphLog).toHaveBeenCalledTimes(2))

    loads[1].resolve([COMMIT])
    await vi.waitFor(() => expect(wrapper.text()).toContain('1 commits'))
    expect(wrapper.text()).not.toContain('Could not read history')
  })

  /** Asks to check out `branch` in a dirty repo, then presses the toast with `path` shown. */
  async function confirmCheckout(branch: string, path: string): Promise<void> {
    vi.mocked(runCheckout).mockClear()
    useGitStore().isDirty = true
    loads[0].resolve([{ ...COMMIT, refs: [{ type: 'branch', name: branch }] }])
    await vi.waitFor(() => wrapper.getComponent({ name: 'HistoryRow' }))
    await wrapper.getComponent({ name: 'HistoryRow' }).trigger('contextmenu')
    const menu = wrapper.findComponent({ name: 'ContextMenu' })
    const items = (menu.props('items') as ContextMenuItem[][]).flat()
    items.find((item) => item.label === `Checkout ${branch}`)!.onSelect!(new Event('select'))

    const button = (): HTMLButtonElement | undefined =>
      [...document.querySelectorAll('button')].find(
        (el) => el.textContent?.trim() === `Checkout ${branch}`
      )
    await vi.waitFor(() => expect(button()).toBeDefined())
    // A press in the same tick as the toast appears is lost.
    await settle()
    const app = useAppStore()
    app.currentProject = { name: 'x', path } as typeof app.currentProject
    button()!.click()
  }

  it('checks out from the toast while the same repo is active', async () => {
    await confirmCheckout('main', '/a')
    await vi.waitFor(() => expect(runCheckout).toHaveBeenCalledWith('main'))
  })

  it('leaves another repo alone when it became active before the toast was pressed', async () => {
    await confirmCheckout('feature', '/b')
    await vi.waitFor(() => expect(document.body.textContent).toContain("Didn't check out feature"))
    expect(runCheckout).not.toHaveBeenCalled()
  })
})
