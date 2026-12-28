import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyDefaultTheme, followDesktopTheme } from '../shim/theme'
import { CUSTOM_CSS_STYLE_ID } from '@renderer/theme/customCss'
import type { SettingsSchema } from '@shared/settings'

/**
 * What a phone wears (spec-kleron-remote R1-11, D14's "looks like Kleron").
 *
 * Activating a custom theme on the desktop flattens it into ordinary settings —
 * `theme.name` holds its base, `theme.overrides` its tokens, `theme.customCss`
 * its CSS — and those keys already travel over `settings:getAll`. These tests
 * pin that, because the spec recorded the opposite.
 */
const CUSTOM_CSS = ':root { --kleron-test: 1px; }'

function settings(over: Partial<SettingsSchema> = {}): Partial<SettingsSchema> {
  return {
    'appearance.colorMode': 'dark',
    'theme.name': 'kleron-dark',
    ...over
  }
}

function stubApi(value: Partial<SettingsSchema>): void {
  // The two channels the follower uses; `onSettingsChanged` hands back its
  // listener so a test can push an update the way the gateway's SSE does.
  Object.defineProperty(globalThis, 'window', { value: globalThis, writable: true })
  ;(globalThis as unknown as { api: unknown }).api = {
    settingsGetAll: vi.fn(async () => value),
    onSettingsChanged: (fn: (next: unknown) => void) => {
      pushSettings = fn
      return () => {}
    }
  }
}

let pushSettings: ((next: unknown) => void) | null = null

const customSheet = (): HTMLStyleElement | null =>
  document.getElementById(CUSTOM_CSS_STYLE_ID) as HTMLStyleElement | null

describe('the theme a paired phone wears', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    document.documentElement.className = ''
    pushSettings = null
  })

  it("takes a custom theme's base and tokens, because activating one writes them to settings", async () => {
    stubApi(
      settings({
        'theme.name': 'kleron-light',
        'appearance.colorMode': 'light',
        'theme.overrides': { 'surface.canvas': '#ff0000' }
      })
    )
    await followDesktopTheme()

    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.style.getPropertyValue('--kleron-surface-canvas')).toBe(
      '#ff0000'
    )
  })

  it("injects the desktop's Custom CSS layer, and clears it when it is switched off", async () => {
    stubApi(settings({ 'theme.customCssEnabled': true, 'theme.customCss': CUSTOM_CSS }))
    await followDesktopTheme()
    expect(customSheet()?.textContent).toBe(CUSTOM_CSS)

    // The sheet is emptied rather than removed, so the CSS comes back on the
    // next change without a reload — the same thing the desktop does.
    pushSettings?.(settings({ 'theme.customCssEnabled': false, 'theme.customCss': CUSTOM_CSS }))
    expect(customSheet()?.textContent).toBe('')
  })

  it('leaves Custom CSS alone when the desktop has it off', async () => {
    stubApi(settings({ 'theme.customCssEnabled': false, 'theme.customCss': CUSTOM_CSS }))
    await followDesktopTheme()
    expect(customSheet()?.textContent ?? '').toBe('')
  })

  it('follows the polish flags, with no glass behind the page', async () => {
    stubApi(settings({ 'appearance.polish.depth': true, 'appearance.polish.glass': true }))
    await followDesktopTheme()

    const root = document.documentElement
    expect(root.dataset.fxDepth).toBe('on')
    expect(root.dataset.fxSheen).toBe('off')
    expect(root.dataset.fxGlass).toBe('on')
    // A phone has no window behind the page, whatever the desktop is doing.
    expect(root.dataset.fxGlassWindow ?? 'off').toBe('off')
  })

  it('shows a fresh desktop install before any desktop has answered', () => {
    applyDefaultTheme()
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(customSheet()?.textContent ?? '').toBe('')
  })
})
