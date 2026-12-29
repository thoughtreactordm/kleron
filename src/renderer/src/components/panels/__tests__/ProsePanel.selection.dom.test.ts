import { afterEach, expect, it, vi } from 'vitest'
import type { Editor } from '@tiptap/core'
import type { VueWrapper } from '@vue/test-utils'
import ProsePanel from '@renderer/components/panels/ProsePanel.vue'
import { useProseStore } from '@renderer/stores/prose'
import type { MarkdownDoc } from '@renderer/types'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const doc = (id: string): MarkdownDoc => ({
  id,
  filename: `${id}.md`,
  filepath: `/proj/${id}.md`,
  title: id,
  isDirty: false,
  content: `Text of ${id}`
})

it('drops the selection when another doc is opened outside the tab strip', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  stubWindowApi()
  wrapper = mountInApp(ProsePanel, { global: { stubs: { ProseNavigator: true } } }).wrapper
  const prose = useProseStore()
  prose.openTab(doc('b'))
  prose.openTab(doc('a'))
  await settle()

  const a = await vi.waitFor(() => {
    const el = [...document.querySelectorAll<HTMLElement & { editor?: Editor }>('.tiptap')].find(
      (e) => e.textContent?.includes('Text of a')
    )
    expect(el?.editor).toBeDefined()
    return el!.editor!
  })
  a.commands.selectAll()
  await settle()
  expect(document.body.textContent).toContain('Drag to chat')

  prose.setActive('b')
  await settle()
  expect(document.body.textContent).not.toContain('Drag to chat')
})
