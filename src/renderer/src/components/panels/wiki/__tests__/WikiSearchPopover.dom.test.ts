import { afterEach, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import WikiSearchPopover from '@renderer/components/panels/wiki/WikiSearchPopover.vue'
import { useAppStore } from '@renderer/stores/app'
import { useWikiStore } from '@renderer/stores/wiki'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper

afterEach(() => {
  vi.unstubAllGlobals()
  wrapper?.unmount()
  document.body.innerHTML = ''
})

it('opens a result that sits in a subfolder', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  stubWindowApi({
    wikiGetIndex: vi.fn(async () => [{ name: 'guides/setup', title: 'Setup', kind: 'wiki' }]),
    wikiSearch: vi.fn(async () => [{ name: 'guides/setup', title: 'Setup', excerpt: '' }])
  })
  wrapper = mountInApp(WikiSearchPopover, { props: { open: true } }).wrapper
  useAppStore().currentProject = { path: '/proj', name: 'proj' }
  await settle()

  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input')!
  input.value = 'setup'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  const result = await vi.waitFor(() => {
    const button = document.querySelector<HTMLButtonElement>('[role="dialog"] li button')
    expect(button).not.toBeNull()
    return button!
  })
  result.click()
  await settle()

  const wiki = useWikiStore()
  expect(wiki.getTab(wiki.activeTabId!)?.history).toEqual(['/proj/.kleron/wiki/guides/setup.md'])
})
