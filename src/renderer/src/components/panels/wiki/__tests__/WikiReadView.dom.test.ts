import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h as createElement } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import WikiReadView from '@renderer/components/panels/wiki/WikiReadView.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const h = vi.hoisted(() => ({ notifyError: vi.fn() }))
vi.mock('@renderer/utils/notifyError', () => ({ notifyError: h.notifyError }))

let wrapper: VueWrapper

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
  h.notifyError.mockClear()
})

const MarkdownViewer = defineComponent({
  emits: ['wikilinkClick'],
  setup: (_, { emit }) => {
    return () =>
      createElement('a', { id: 'link', onClick: () => emit('wikilinkClick', 'New Doc', {}) })
  }
})

async function clickLink(api: Record<string, unknown>): Promise<void> {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  stubWindowApi({ wikiGetIndex: vi.fn(async () => []), fsReadFile: vi.fn(async () => ''), ...api })
  const tab = { id: 't', title: 'A', mode: 'read', isDirty: false, history: ['/a.md'], cursor: 0 }
  wrapper = mountInApp(WikiReadView, {
    props: { tab, showToc: false, showMeta: false, showBacklinks: false },
    global: { stubs: { MarkdownViewer, WikiBacklinks: true, DocToc: true } }
  }).wrapper
  await settle()
  document.querySelector<HTMLElement>('#link')!.click()
  await settle()
}

it('says why a broken wikilink could not be created', async () => {
  const error = new Error('A wiki document named "new-doc" already exists.')
  await clickLink({
    wikiResolveLink: vi.fn(async () => ({ status: 'broken' })),
    wikiCreate: vi.fn(() => Promise.reject(error))
  })
  expect(h.notifyError).toHaveBeenCalledWith({ title: 'Couldn\'t create "New Doc"', error })
})

it('says so when a wikilink could not be looked up', async () => {
  const error = new Error('No project is open in Kleron.')
  await clickLink({ wikiResolveLink: vi.fn(() => Promise.reject(error)) })
  expect(h.notifyError).toHaveBeenCalledWith({ title: 'Couldn\'t open "New Doc"', error })
})
