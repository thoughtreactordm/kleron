// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_THEME_CSS_BYTES } from '@shared/theme'
import { applyCustomCss, CUSTOM_CSS_STYLE_ID } from '../customCss'

describe('applyCustomCss (spec-themes-2 TH4)', () => {
  afterEach(() => {
    document.head.innerHTML = ''
  })

  it('does not inject custom CSS when disabled and clears textContent on kill-switch toggle', () => {
    expect(applyCustomCss(false, 'body { color: red; }')).toBeNull()
    expect(document.getElementById(CUSTOM_CSS_STYLE_ID)).toBeNull()

    const el = applyCustomCss(true, ':root { --ui-radius: 12px; }')
    expect(el).not.toBeNull()
    expect(el?.id).toBe(CUSTOM_CSS_STYLE_ID)
    expect(el?.textContent).toBe(':root { --ui-radius: 12px; }')

    // Toggling off immediately clears textContent without removing the managed element.
    const cleared = applyCustomCss(false, ':root { --ui-radius: 12px; }')
    expect(cleared).toBe(el)
    expect(cleared?.textContent).toBe('')
    expect(document.querySelectorAll(`#${CUSTOM_CSS_STYLE_ID}`)).toHaveLength(1)
  })

  it('always places the single managed <style> element after base tokens and polish.css in <head>', () => {
    const baseStyle = document.createElement('style')
    baseStyle.id = 'base-tokens'
    baseStyle.textContent = ':root { --kleron-accent: blue; }'
    document.head.appendChild(baseStyle)

    const polishStyle = document.createElement('style')
    polishStyle.id = 'polish-layer'
    polishStyle.textContent = '[data-fx-depth="on"] { box-shadow: 0 2px 4px black; }'
    document.head.appendChild(polishStyle)

    const el = applyCustomCss(true, '[data-fx-depth="on"] { box-shadow: none; }')
    expect(document.head.lastElementChild).toBe(el)

    // Even if another stylesheet is appended later, re-applying moves custom CSS back to the end.
    const lateStyle = document.createElement('style')
    lateStyle.textContent = '.late { color: green; }'
    document.head.appendChild(lateStyle)

    const reordered = applyCustomCss(true, '[data-fx-depth="on"] { box-shadow: 0 0 0; }')
    expect(reordered).toBe(el)
    expect(document.head.lastElementChild).toBe(el)
    expect(document.querySelectorAll(`#${CUSTOM_CSS_STYLE_ID}`)).toHaveLength(1)
  })

  it('writes strictly via textContent and rejects oversized or NUL-byte CSS payloads', () => {
    const withHtml = 'body {} </style><script>window.__xss = true</script>'
    const el = applyCustomCss(true, withHtml)
    expect(el?.textContent).toBe(withHtml)
    expect(el?.querySelector('script')).toBeNull()
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined()

    const tooLarge = 'a'.repeat(MAX_THEME_CSS_BYTES + 1)
    applyCustomCss(true, tooLarge)
    expect(el?.textContent).toBe('')

    applyCustomCss(true, 'body { color: red; }\0')
    expect(el?.textContent).toBe('')
  })
})
