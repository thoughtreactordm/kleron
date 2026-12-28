import { afterEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import WikiPanel from '@renderer/components/panels/wiki/WikiPanel.vue'
import { useWikiSearch } from '@renderer/composables/useWikiSearch'
import { useWikiStore } from '@renderer/stores/wiki'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper

afterEach(() => {
  useWikiSearch().open.value = false
  wrapper?.unmount()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const panel = (instanceId: string): ReturnType<typeof h> =>
  h('div', { id: instanceId }, h(WikiPanel, { params: { params: { instanceId } } }))

it('opens one search dialog with two Wiki panels mounted', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  stubWindowApi()
  wrapper = mountInApp(
    { render: () => [panel('wiki'), panel('wiki-2')] },
    { global: { stubs: { WikiEditView: true, WikiReadView: true, WikiEmptyState: true } } }
  ).wrapper
  await settle()
  const wiki = useWikiStore()
  wiki.openInNewTab({ path: '/b.md' }, 'wiki-2')
  wiki.setActiveInstance('wiki')
  await settle()

  document.querySelector<HTMLElement>('#wiki-2 [aria-label="Search wiki"]')!.click()
  await settle()
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1)
  expect(wiki.activeInstanceId).toBe('wiki-2')
})

it('sizes the Back and Forward buttons like the rest of the toolbar', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  stubWindowApi()
  wrapper = mountInApp(WikiPanel, {
    global: { stubs: { WikiEditView: true, WikiReadView: true, WikiEmptyState: true } }
  }).wrapper
  useWikiStore().openTab({ path: '/a.md' })
  await settle()
  const size = (label: string): string | undefined =>
    [...document.querySelector(`[aria-label="${label}"]`)!.classList].find((c) => /^text-/.test(c))
  expect(size('Back')).toBe(size('Toggle metadata'))
})
