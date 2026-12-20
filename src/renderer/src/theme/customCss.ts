/**
 * Managed Custom CSS override layer (spec-themes-2 TH4).
 *
 * Injects a single `<style id="kleron-custom-theme-css">` at the end of
 * `document.head` so user CSS always cascades after base theme tokens,
 * `bridge.css`, and `polish.css`. Content is written strictly via
 * `textContent` and validated against the 128 KB / NUL-byte cap.
 *
 * Turning `theme.customCssEnabled` off immediately clears `textContent`
 * without erasing the stored CSS string, providing one-click safe recovery.
 */

import { validateThemeCss } from '@shared/theme'

export const CUSTOM_CSS_STYLE_ID = 'kleron-custom-theme-css'

export const CUSTOM_CSS_KEYS = {
  enabled: 'theme.customCssEnabled',
  css: 'theme.customCss'
} as const

function findManagedStyleElement(doc: Document): HTMLStyleElement | null {
  const existing = doc.getElementById(CUSTOM_CSS_STYLE_ID)
  if (!existing) return null
  return existing.tagName.toLowerCase() === 'style' ? (existing as HTMLStyleElement) : null
}

/**
 * Apply or clear the managed custom CSS `<style>` element.
 *
 * Always appends the managed element at the end of `<head>` when active so it
 * sits after base tokens and `polish.css`, even if styles are injected later.
 */
export function applyCustomCss(
  enabled: boolean,
  css: string,
  doc: Document = document
): HTMLStyleElement | null {
  let styleEl = findManagedStyleElement(doc)

  if (!enabled) {
    if (styleEl && styleEl.textContent !== '') {
      styleEl.textContent = ''
    }
    return styleEl
  }

  const validated = validateThemeCss(css)
  const nextCss = validated.ok ? validated.css : ''

  if (nextCss.length === 0) {
    if (styleEl && styleEl.textContent !== '') {
      styleEl.textContent = ''
    }
    return styleEl
  }

  if (!styleEl) {
    styleEl = doc.createElement('style')
    styleEl.id = CUSTOM_CSS_STYLE_ID
    doc.head.appendChild(styleEl)
  } else if (styleEl.parentNode !== doc.head || doc.head.lastElementChild !== styleEl) {
    // Keep the override sheet at the very end of <head>, after base tokens and polish.css.
    doc.head.appendChild(styleEl)
  }

  // Strictly textContent — never innerHTML — so scripts/tags cannot execute.
  if (styleEl.textContent !== nextCss) {
    styleEl.textContent = nextCss
  }

  return styleEl
}
