import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import BrutalOverlay from '@renderer/components/BrutalOverlay.vue'
import { useWellbeingStore } from '@renderer/stores/wellbeing'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

// The break overlay is a non-dismissible alert dialog (WS49-1): named, modal,
// focus moves into it, Escape doesn't close it, and only the button does.

describe('BrutalOverlay', () => {
  let wrapper: VueWrapper
  beforeEach(() => {
    stubWindowApi()
  })
  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function open(): Promise<ReturnType<typeof useWellbeingStore>> {
    ;({ wrapper } = mountInApp(BrutalOverlay))
    const store = useWellbeingStore()
    store.brutalActive = true
    store.brutalSource = 'Pomodoro'
    store.brutalMessage = 'Stand up and stretch.'
    await settle()
    return store
  }

  it('renders nothing while no break is due', async () => {
    ;({ wrapper } = mountInApp(BrutalOverlay))
    await settle()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('opens as a named, described modal dialog', async () => {
    await open()
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    const title = document.getElementById(dialog!.getAttribute('aria-labelledby')!)
    expect(title?.textContent).toContain('Take a Break')
    const description = document.getElementById(dialog!.getAttribute('aria-describedby')!)
    expect(description?.textContent).toContain('Pomodoro')
    expect(dialog!.textContent).toContain('Stand up and stretch.')
  })

  it('moves focus inside the dialog', async () => {
    await open()
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('ignores Escape: the acknowledge button is the only way out', async () => {
    const store = await open()
    press('Escape')
    await settle()
    expect(store.brutalActive).toBe(true)
    expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  })

  it('closes when acknowledged', async () => {
    const store = await open()
    const button = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('I acknowledge')
    )
    expect(button).toBeDefined()
    button!.click()
    await settle()
    expect(store.brutalActive).toBe(false)
    expect(store.brutalMessage).toBe('')
  })

  it('marks its overlay as fx-scrim-custom while keeping its dark break scrim classes', async () => {
    await open()
    const overlay = document.querySelector('[data-slot="overlay"]')
    expect(overlay).not.toBeNull()
    expect(overlay!.classList.contains('fx-scrim')).toBe(true)
    expect(overlay!.classList.contains('fx-scrim-custom')).toBe(true)
    expect(overlay!.classList.contains('bg-black/50')).toBe(true)
    expect(overlay!.classList.contains('dark:bg-black/70')).toBe(true)
    expect(overlay!.classList.contains('backdrop-blur-sm')).toBe(true)
    expect(overlay!.classList.contains('bg-elevated/75')).toBe(false)
  })
})
