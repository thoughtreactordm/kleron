import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { usePanelCommands } from '@renderer/composables/commands/usePanelCommands'
import { useCommandRegistry } from '@renderer/composables/useCommandRegistry'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import StorageTab from '../StorageTab.vue'

const evaluate = vi.fn()
let wrapper: VueWrapper

async function openEntry(value: string): Promise<HTMLTextAreaElement> {
  evaluate.mockResolvedValue({ result: JSON.stringify([['cart', value]]) })
  ;({ wrapper } = mountInApp(StorageTab, { props: { activeSessionId: 's1' } }))
  await settle()
  document.querySelector<HTMLElement>('tbody tr')!.click()
  await settle()
  evaluate.mockClear()
  return document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Value"]')!
}

async function save(): Promise<void> {
  const buttons = [...document.querySelectorAll('button')]
  buttons.find((b) => b.textContent?.trim() === 'Save')!.click()
  await settle()
}

beforeEach(() => {
  stubWindowApi()
  vi.stubGlobal('kleron', { preview: { evaluate, onSessionNavigated: () => () => {} } })
})
afterEach(() => {
  wrapper.unmount()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('StorageTab editor', () => {
  it('indents JSON, and writes nothing when it is saved unchanged', async () => {
    const editor = await openEntry('{"a":1}')
    expect(editor.value).toBe('{\n  "a": 1\n}')
    await save()
    expect(evaluate).not.toHaveBeenCalled()
  })

  it.each(['12345678901234567890', '{"id":12345678901234567890}'])(
    'shows %s with every digit',
    async (value) => {
      expect((await openEntry(value)).value).toBe(value)
    }
  )

  it('writes an edited value', async () => {
    const editor = await openEntry('dark')
    editor.value = 'light'
    editor.dispatchEvent(new Event('input'))
    await save()
    expect(evaluate).toHaveBeenCalledWith('s1', {
      expression: 'localStorage.setItem("cart", "light")'
    })
  })
})

it('reads the entries again on Insights: Refresh Storage', async () => {
  evaluate.mockResolvedValue({ result: '[]' })
  const Host = defineComponent({
    setup: () => {
      usePanelCommands()
      return () => h(StorageTab, { activeSessionId: 's1' })
    }
  })
  ;({ wrapper } = mountInApp(Host))
  await settle()
  evaluate.mockClear()
  const { commands } = useCommandRegistry()
  commands.value.find((c) => c.id === 'insights:refresh-storage')!.action()
  await settle()
  expect(evaluate).toHaveBeenCalledTimes(1)
})
