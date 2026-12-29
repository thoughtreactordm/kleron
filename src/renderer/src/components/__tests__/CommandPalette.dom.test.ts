import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { reactive } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import CommandPalette from '@renderer/components/CommandPalette.vue'
import { useCommandRegistry } from '@renderer/composables/useCommandRegistry'
import { useAppStore } from '@renderer/stores/app'
import { useWikiStore } from '@renderer/stores/wiki'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

// The palette is a named modal dialog around a named listbox, driven from its search input: a
// prefix picks the scope, arrows move the highlight, Enter runs the highlighted item and Escape
// closes.

describe('CommandPalette', () => {
  let wrapper: VueWrapper
  const props = reactive({ modelValue: false, mode: 'file' as const })

  beforeEach(() => {
    stubWindowApi({ listProjectFiles: vi.fn(async () => []) })
    props.modelValue = false
  })
  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function open(): Promise<HTMLInputElement> {
    // Mounted closed, then opened: the palette resets its scope on open.
    ;({ wrapper } = mountInApp(CommandPalette, { props }))
    props.modelValue = true
    await settle()
    return document.querySelector<HTMLInputElement>('[role="dialog"] input')!
  }

  async function type(input: HTMLInputElement, value: string): Promise<void> {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }

  const dialog = (): HTMLElement | null => document.querySelector('[role="dialog"]')
  const highlighted = (): HTMLElement | null =>
    document.querySelector('[role="option"][data-highlighted]')

  it('opens as a dialog named "Command palette" with focus in its search input', async () => {
    const input = await open()
    const labelledBy = dialog()!.getAttribute('aria-labelledby')!
    expect(document.getElementById(labelledBy)?.textContent).toBe('Command palette')
    expect(document.activeElement).toBe(input)
  })

  it('names its results listbox', async () => {
    await open()
    expect(document.querySelector('[role="listbox"]')?.getAttribute('aria-label')).toBe('Results')
  })

  it('switches scope on a prefix and lists commands as options', async () => {
    const input = await open()
    await type(input, '>')
    expect(dialog()!.textContent).toContain('>')
    expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(0)
  })

  it('moves the highlight with the arrow keys and runs the highlighted command on Enter', async () => {
    const action = vi.fn()
    const registry = useCommandRegistry()
    onTestFinished(() => registry.unregisterCommand('test.zebra'))
    registry.registerCommand(
      { id: 'test.zebra', label: 'Zebra crossing test command', category: 'General' },
      action
    )
    const input = await open()
    await type(input, '>Zebra crossing')
    const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
    expect(options.map((o) => o.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('Zebra crossing test command')])
    )
    press('ArrowDown', {}, input)
    press('ArrowUp', {}, input)
    await settle()
    expect(highlighted()?.textContent).toContain('Zebra crossing test command')
    press('Enter', {}, input)
    await settle()
    expect(action).toHaveBeenCalledOnce()
    expect(wrapper.findComponent(CommandPalette).emitted('update:modelValue')?.at(-1)).toEqual([
      false
    ])
  })

  it.each([
    ['!', 'Run in terminal…'],
    ['@', 'Select model…']
  ])(
    'stays in the %s scope when its text starts with another prefix',
    async (scope, placeholder) => {
      const input = await open()
      await type(input, scope)
      for (const text of ['~/bin/deploy.sh', '#12 is broken', '? what is this', '@here']) {
        await type(input, text)
        expect(input.placeholder).toBe(placeholder)
        expect(input.value).toBe(text)
      }
    }
  )

  it('opens a wiki doc that sits in a subfolder', async () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
    onTestFinished(() => void vi.unstubAllGlobals())
    stubWindowApi({
      gitStatus: vi.fn(async () => ({ ok: true, isRepo: false })),
      listProjectFiles: vi.fn(async () => []),
      wikiGetIndex: vi.fn(async () => [{ name: 'guides/setup', title: 'Setup', kind: 'wiki' }]),
      wikiSearch: vi.fn(async () => [{ name: 'guides/setup', title: 'Setup', excerpt: '' }])
    })
    const input = await open()
    useAppStore().currentProject = { path: '/proj', name: 'proj' }
    await type(input, '?')
    await type(input, 'setup')
    await vi.waitFor(() => expect(highlighted()?.textContent).toContain('Setup'))
    press('Enter', {}, input)
    await settle()

    const wiki = useWikiStore()
    expect(wiki.getTab(wiki.activeTabId!)?.history).toEqual(['/proj/.kleron/wiki/guides/setup.md'])
  })

  it('closes on Escape', async () => {
    await open()
    press('Escape')
    await settle()
    expect(wrapper.findComponent(CommandPalette).emitted('update:modelValue')?.at(-1)).toEqual([
      false
    ])
  })
})
