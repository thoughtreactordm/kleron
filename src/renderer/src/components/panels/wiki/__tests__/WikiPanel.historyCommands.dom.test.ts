import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import WikiPanel from '@renderer/components/panels/wiki/WikiPanel.vue'
import { useCommandRegistry } from '@renderer/composables/useCommandRegistry'
import { useWikiCommands } from '@renderer/composables/commands/useWikiCommands'
import { useWikiStore } from '@renderer/stores/wiki'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

let wrapper: VueWrapper

afterEach(() => {
  wrapper?.unmount()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const Host = defineComponent({
  setup() {
    useWikiCommands()
    return () => h(WikiPanel)
  }
})

const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
    (b) => b.textContent?.trim() === label
  )

it('asks about unsaved edits before Wiki: Back and Wiki: Forward from the palette', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  stubWindowApi()
  wrapper = mountInApp(Host, {
    global: { stubs: { WikiEditView: true, WikiReadView: true, WikiEmptyState: true } }
  }).wrapper
  const { commands } = useCommandRegistry()
  const run = async (id: string): Promise<void> => {
    commands.value.find((c) => c.id === id)!.action()
    await settle()
  }
  const wiki = useWikiStore()
  const tabId = wiki.openTab({ path: '/a.md', mode: 'edit' })
  wiki.navigate(tabId, '/b.md')
  await settle()
  const path = (): string => wiki.currentPath(wiki.getTab(tabId)!)

  wiki.setDirty(tabId, true)
  await run('wiki:back')
  expect(path()).toBe('/b.md')
  button('Cancel')!.click()
  await settle()
  expect(path()).toBe('/b.md')

  await run('wiki:back')
  button('Discard')!.click()
  await settle()
  expect(path()).toBe('/a.md')

  wiki.setDirty(tabId, true)
  await run('wiki:forward')
  expect(path()).toBe('/a.md')
  button('Discard')!.click()
  await settle()
  expect(path()).toBe('/b.md')

  // Nothing unsaved: no prompt.
  await run('wiki:back')
  expect(path()).toBe('/a.md')

  // Unsaved, but with nothing to go back to: no prompt either.
  wiki.setDirty(tabId, true)
  await run('wiki:back')
  expect(button('Discard')).toBeUndefined()
})
