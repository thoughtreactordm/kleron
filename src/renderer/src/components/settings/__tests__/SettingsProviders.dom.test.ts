import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import SettingsProviders from '@renderer/components/settings/SettingsProviders.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useCommandRegistry } from '@renderer/composables/useCommandRegistry'
import { usePanelCommands } from '@renderer/composables/commands/usePanelCommands'
import { PROVIDER_BRANDS } from '@renderer/utils/providerBrands'
import { BRAND_ORDER, MODEL_PICKER_SETTING_KEYS, OTHER_BRAND } from '@shared/models/pickerPrefs'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

function findTableRows(): HTMLTableRowElement[] {
  return Array.from(document.body.querySelectorAll<HTMLTableRowElement>('tbody tr')).filter((tr) =>
    Boolean(tr.querySelector('[data-brand-row]'))
  )
}

function renderedBrandOrder(): string[] {
  return findTableRows().map(
    (tr) => tr.querySelector<HTMLElement>('[data-brand-row]')?.getAttribute('data-brand-row') ?? ''
  )
}

function findButtonByAriaLabel(label: string): HTMLButtonElement | null {
  return document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
}

function findSwitchByAriaLabel(label: string): HTMLButtonElement | null {
  return document.body.querySelector<HTMLButtonElement>(
    `button[role="switch"][aria-label="${label}"]`
  )
}

function createDragEvent(type: string, dataTransfer: Record<string, unknown>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  return event
}

describe('SettingsProviders — brand ordering, visibility & Model Picker subsection (WS58-4)', () => {
  const activeWrappers: Array<{ unmount: () => void }> = []

  function mountProviders(
    pinia: ReturnType<typeof createPinia>,
    props: Record<string, unknown> = {}
  ): ReturnType<typeof mountInApp>['wrapper'] {
    const { wrapper } = mountInApp(SettingsProviders, { pinia, props })
    activeWrappers.push(wrapper)
    return wrapper
  }

  beforeEach(() => {
    stubWindowApi({
      settingsSet: vi.fn(async () => ({ ok: true })),
      ollamaDetect: vi.fn(async () => ({ running: false, models: [] })),
      secretsStatus: vi.fn(async () => ({
        encryptionAvailable: true,
        plaintextFallbackAllowed: false,
        configured: {}
      })),
      usageProviders: vi.fn(async () => [])
    })
  })

  afterEach(() => {
    while (activeWrappers.length > 0) {
      activeWrappers.pop()?.unmount()
    }
    document.body.innerHTML = ''
  })

  it('lists every supported provider brand in canonical order (without kimi) and pins other non-hideable last', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)

    mountProviders(pinia)
    await settle()

    const order = renderedBrandOrder()
    expect(order).toEqual([...BRAND_ORDER])
    for (const def of PROVIDER_BRANDS) {
      expect(order).toContain(def.brand)
    }
    expect(order).not.toContain('kimi')
    expect(order[order.length - 1]).toBe(OTHER_BRAND)

    // Ollama has drag handle and Show in picker switch; Other has neither reorder controls nor an enabled switch
    expect(document.body.querySelector('[data-brand-drag-handle="ollama"]')).not.toBeNull()
    expect(findSwitchByAriaLabel('Show Ollama in picker')?.disabled).toBe(false)

    expect(document.body.querySelector('[data-brand-drag-handle="other"]')).toBeNull()
    const otherSwitch = findSwitchByAriaLabel('Show Other in picker')
    expect(otherSwitch).not.toBeNull()
    expect(otherSwitch?.disabled).toBe(true)
    expect(otherSwitch?.getAttribute('aria-checked')).toBe('true')
  })

  it('reorders brands via Up/Down buttons and drag handle, persisting models.brandOrder while keeping other last', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()

    mountProviders(pinia)
    await settle()

    // First brand Move up is disabled; Move down moves Claude below Codex
    const moveClaudeUp = findButtonByAriaLabel('Move Claude up')
    const moveClaudeDown = findButtonByAriaLabel('Move Claude down')
    expect(moveClaudeUp?.disabled).toBe(true)
    expect(moveClaudeDown?.disabled).toBe(false)

    moveClaudeDown?.click()
    await settle()

    expect(renderedBrandOrder().slice(0, 3)).toEqual(['openai', 'claude', 'cursor'])
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.brandOrder).slice(0, 3)).toEqual([
      'openai',
      'claude',
      'cursor'
    ])
    expect(renderedBrandOrder().at(-1)).toBe(OTHER_BRAND)

    // Drag Ollama onto row 0 (Codex)
    const ollamaHandle = document.body.querySelector<HTMLElement>(
      '[data-brand-drag-handle="ollama"]'
    )!
    const firstRow = findTableRows()[0]
    const dataTransfer = {
      effectAllowed: 'none',
      dropEffect: 'none',
      setData: vi.fn(),
      getData: vi.fn()
    }
    ollamaHandle.dispatchEvent(createDragEvent('dragstart', dataTransfer))
    await settle()
    firstRow.dispatchEvent(createDragEvent('dragover', dataTransfer))
    await settle()
    firstRow.dispatchEvent(createDragEvent('drop', dataTransfer))
    ollamaHandle.dispatchEvent(createDragEvent('dragend', dataTransfer))
    await settle()

    expect(renderedBrandOrder().slice(0, 3)).toEqual(['ollama', 'openai', 'claude'])
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.brandOrder).slice(0, 3)).toEqual([
      'ollama',
      'openai',
      'claude'
    ])
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.brandOrder)).not.toContain(OTHER_BRAND)
  })

  it('toggles Show in picker switches, guards hiding the last visible brand, and Reset order restores defaults', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()

    mountProviders(pinia)
    await settle()

    // Reset order hidden while both brandOrder and hiddenBrands are empty
    const findResetBtn = (): HTMLButtonElement | undefined =>
      Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.trim() === 'Reset order'
      )
    expect(findResetBtn()).toBeUndefined()

    // Hide Ollama via its Show in picker switch
    const ollamaSwitch = findSwitchByAriaLabel('Show Ollama in picker')!
    expect(ollamaSwitch.getAttribute('aria-checked')).toBe('true')
    ollamaSwitch.click()
    await settle()

    expect(settings.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands)).toEqual(['ollama'])
    expect(findSwitchByAriaLabel('Show Ollama in picker')?.getAttribute('aria-checked')).toBe(
      'false'
    )
    expect(findResetBtn()).toBeDefined()

    // Hide all remaining supported brands except Claude -> Claude switch must disable (last visible guard)
    const allExceptClaude = PROVIDER_BRANDS.map((d) => d.brand).filter((b) => b !== 'claude')
    await settings.set(MODEL_PICKER_SETTING_KEYS.hiddenBrands, [...allExceptClaude])
    await settings.set(MODEL_PICKER_SETTING_KEYS.brandOrder, ['ollama', 'claude'])
    await settle()

    const claudeSwitch = findSwitchByAriaLabel('Show Claude in picker')!
    expect(claudeSwitch.disabled).toBe(true)
    expect(claudeSwitch.getAttribute('aria-checked')).toBe('true')

    // Reset order clears both brandOrder and hiddenBrands
    findResetBtn()?.click()
    await settle()

    expect(settings.get(MODEL_PICKER_SETTING_KEYS.brandOrder)).toEqual([])
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.hiddenBrands)).toEqual([])
    expect(findResetBtn()).toBeUndefined()
    expect(findSwitchByAriaLabel('Show Claude in picker')?.disabled).toBe(false)
  })

  it('renders Model Picker subsection with favorite count and Clear recent models action', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set(MODEL_PICKER_SETTING_KEYS.favorites, ['claude-opus-5.5', 'codex-gpt-6.3'])
    await settings.set(MODEL_PICKER_SETTING_KEYS.recent, ['cursor-composer-2.5'])

    mountProviders(pinia)
    await settle()

    expect(document.body.textContent).toContain('Model Picker')
    expect(document.body.textContent).toContain('2 models')
    expect(document.body.textContent).toContain('1 model')

    const clearBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Clear recent models'
    )
    expect(clearBtn).toBeDefined()
    expect(clearBtn?.disabled).toBe(false)

    clearBtn?.click()
    await settle()

    expect(settings.get(MODEL_PICKER_SETTING_KEYS.recent)).toEqual([])
    expect(clearBtn?.disabled).toBe(true)
  })

  it('wires Command Palette actions for Models: Manage Visible Brands and Models: Clear Recent Models', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const settings = useSettingsStore()
    await settings.set('experience.mode', 'advanced')
    await settings.set(MODEL_PICKER_SETTING_KEYS.recent, ['claude-opus-5.5', 'codex-gpt-6.3'])

    usePanelCommands()
    const { commands } = useCommandRegistry()

    const manageCmd = commands.value.find((c) => c.id === 'models:manage-visible-brands')
    const clearCmd = commands.value.find((c) => c.id === 'models:clear-recent')
    expect(manageCmd?.label).toBe('Models: Manage Visible Brands')
    expect(clearCmd?.label).toBe('Models: Clear Recent Models')

    clearCmd?.action()
    await settle()
    expect(settings.get(MODEL_PICKER_SETTING_KEYS.recent)).toEqual([])

    manageCmd?.action()
    await settle()
    const settingsNav = useSettingsNavigationStore()
    expect(settingsNav.requestedSection).toBe('providers')
    expect(settingsNav.isOpen).toBe(true)
  })
})
