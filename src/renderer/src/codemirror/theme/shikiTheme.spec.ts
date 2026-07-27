/**
 * Contract test for the generated Shiki theme.
 *
 * `buildShikiTheme` hand-rolls a TextMate theme object rather than naming a
 * bundled one, so nothing but Shiki itself can confirm the shape is valid — a
 * malformed theme fails at render time in chat, far from this code. This drives
 * a real highlighter to prove the theme loads and actually colours tokens.
 */

import { beforeAll, describe, expect, it } from 'vitest'
import type { SyntaxRole } from './roles'

// `twHex` resolves Tailwind's oklch values through a canvas. The exact colours
// do not matter here — the theme's *shape* does — so a stub that returns
// varying bytes is enough to exercise the real code path in a node test.
function noop(): void {
  return undefined
}

beforeAll(() => {
  let n = 0
  ;(globalThis as unknown as { document: unknown }).document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        clearRect: noop,
        fillRect: noop,
        set fillStyle(_value: string) {
          noop()
        },
        getImageData: () => ({ data: [(n = (n + 37) % 256), (n * 3) % 256, (n * 7) % 256, 255] })
      })
    })
  }
})

describe('buildShikiTheme', () => {
  it('names themes per palette and variant', async () => {
    const { buildShikiTheme, shikiThemeName } = await import('./shikiTheme')

    expect(buildShikiTheme('ember', 'dark').name).toBe(shikiThemeName('ember', 'dark'))
    expect(buildShikiTheme('frost', 'oled').name).toBe('kleron-frost-oled')
  })

  it('reports the right theme type so Shiki picks matching defaults', async () => {
    const { buildShikiTheme } = await import('./shikiTheme')

    expect(buildShikiTheme('ember', 'light').type).toBe('light')
    for (const variant of ['dark', 'dim', 'oled'] as const) {
      expect(buildShikiTheme('ember', variant).type).toBe('dark')
    }
  })

  it('opens with an unscoped default rule', async () => {
    const { buildShikiTheme } = await import('./shikiTheme')
    const theme = buildShikiTheme('ember', 'dark')

    expect(theme.settings[0].scope).toBeUndefined()
    expect(theme.settings[0].settings.foreground).toBeTruthy()
  })

  it('carries font styles across to the TextMate side', async () => {
    const { buildShikiTheme, ROLE_SCOPES_FOR_TEST } = await import('./shikiTheme')
    const theme = buildShikiTheme('ember', 'dark')

    const ruleFor = (role: SyntaxRole): (typeof theme.settings)[number] | undefined =>
      theme.settings.find((rule) => rule.scope === ROLE_SCOPES_FOR_TEST[role])

    expect(ruleFor('comment')?.settings.fontStyle).toBe('italic')
    expect(ruleFor('heading')?.settings.fontStyle).toBe('bold')
    expect(ruleFor('keyword')?.settings.fontStyle).toBeUndefined()
  })

  it('loads into Shiki and colours tokens', { timeout: 60_000 }, async () => {
    const { buildShikiTheme } = await import('./shikiTheme')
    const { getSingletonHighlighter } = await import('shiki')

    const theme = buildShikiTheme('ember', 'dark', 'stone')
    const highlighter = await getSingletonHighlighter({ themes: [], langs: ['typescript'] })
    await highlighter.loadTheme(theme as Parameters<typeof highlighter.loadTheme>[0])

    expect(highlighter.getLoadedThemes()).toContain(theme.name)

    const html = await highlighter.codeToHtml(
      'const greet = (name: string) => `hi ${name}` // note',
      { lang: 'typescript', theme: theme.name }
    )
    const colors = new Set(
      [...html.matchAll(/color:(#[0-9a-fA-F]{6})/gi)].map((match) => match[1].toLowerCase())
    )

    // Keyword, function, param, type, string, comment… a one-liner should
    // still produce well over a handful of distinct roles.
    expect(colors.size).toBeGreaterThan(3)
    expect(html.toLowerCase()).toContain(theme.colors['editor.background'].toLowerCase())
  })
})
