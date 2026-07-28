import { watch, nextTick, onScopeDispose } from 'vue'

import type { Terminal } from '@xterm/xterm'
import type { ITheme } from '@xterm/xterm'
import { useSettingsStore } from '@renderer/stores/settings'
import { ANSI_PALETTES } from '@shared/settings/ansiPalettes'
import { applyMatchUITheme, applyMonacoTheme } from '@renderer/monaco'
import { syncShikiTheme } from '@renderer/utils/shiki'
import { syncMarkdownTheme } from '@renderer/utils/markdown'
import { twHex, twRgba } from '@renderer/utils/cssColor'
import {
  buildEditorTheme,
  isLightColorMode,
  resolveVariant,
  setEditorTheme
} from '@renderer/codemirror/theme'

// ── xterm Terminal registry ────────────────────────────────────────────────

interface RegistryEntry {
  term: Terminal
  refit?: () => void
}

const _terminalRegistry = new Map<string, RegistryEntry>()

export function registerTerminal(id: string, term: Terminal, refit?: () => void): void {
  _terminalRegistry.set(id, { term, refit })
}

export function unregisterTerminal(id: string): void {
  _terminalRegistry.delete(id)
}

export function getTerminalInstance(id: string): Terminal | null {
  return _terminalRegistry.get(id)?.term ?? null
}

// ── xterm theme builder ────────────────────────────────────────────────────

/**
 * Build an xterm ITheme directly from the Tailwind palette (no CSS var
 * resolution) and merge in the requested ANSI palette preset.
 */
export function buildXtermTheme(
  paletteId: string,
  neutral: string,
  primary: string,
  oled = false,
  dim = false
): ITheme {
  const palette = ANSI_PALETTES[paletteId] ?? ANSI_PALETTES['default']

  // Dim takes precedence over OLED — when dim is on, OLED is suppressed.
  const background = dim ? twHex(neutral, 950) : oled ? '#000000' : twHex(neutral, 900)
  const foreground = twHex(neutral, 100)
  const cursor = twHex(primary, 400)
  const selectionBackground = twRgba(primary, 800, 0.5)

  return {
    background,
    foreground,
    cursor,
    cursorAccent: background,
    selectionBackground,
    ...palette
  }
}

// ── CodeMirror sync ───────────────────────────────────────────────────────

/** Last applied appearance, so repeated watcher fires collapse to one apply. */
let lastEditorThemeKey = ''

/**
 * Push the derived theme to every live CodeMirror view, then to Shiki and
 * markdown so inline previews match. All three read the same curated palette,
 * so "the editor and the chat block agree" is structural rather than something
 * we maintain by hand.
 *
 * Deduplicated because six watchers call this and every one of them fires at
 * init with `immediate: true` — and `syncMarkdownTheme` re-registers a
 * markdown-it plugin each time it runs.
 *
 * Monaco keeps its own path until WS15-10 rips it out.
 */
async function syncEditorTheme(): Promise<void> {
  const settings = useSettingsStore()
  const dim = settings.get('appearance.dimMode')
  const oled = settings.get('appearance.oledMode') && !dim
  const neutral = settings.get('appearance.neutralColor')
  const primary = settings.get('appearance.primaryColor')
  const paletteId = settings.get('editor.syntaxPalette')
  const variant = resolveVariant(oled, dim, isLightColorMode())

  const key = `${paletteId}|${variant}|${neutral}|${primary}`
  if (key === lastEditorThemeKey) return
  lastEditorThemeKey = key

  setEditorTheme(buildEditorTheme({ paletteId, variant, neutral, primary }))
  await syncShikiTheme(paletteId, variant, neutral)
  // The Shiki theme registration just changed underneath markdown-it.
  await syncMarkdownTheme()
}

// ── Monaco sync ───────────────────────────────────────────────────────────

// `editor.theme` was a Monaco theme id and went with the rest of the
// Monaco-only keys in WS15-9. What is left of Monaco follows the app chrome and
// nothing else; the code editor's colours come from `editor.syntaxPalette` via
// `syncEditorTheme`.
async function syncMonacoTheme(): Promise<void> {
  const settings = useSettingsStore()
  if (settings.get('appearance.editorMatchUI')) {
    const dim = settings.get('appearance.dimMode')
    const oled = settings.get('appearance.oledMode') && !dim
    await applyMatchUITheme(
      settings.get('appearance.neutralColor'),
      settings.get('appearance.primaryColor'),
      undefined,
      oled,
      dim
    )
  } else {
    await applyMonacoTheme(isLightColorMode() ? 'vs' : 'vs-dark')
  }
}

// ── xterm sync ────────────────────────────────────────────────────────────

export function syncXtermTheme(): void {
  const settings = useSettingsStore()
  const dim = settings.get('appearance.dimMode')
  const oled = settings.get('appearance.oledMode') && !dim
  const theme = buildXtermTheme(
    settings.get('appearance.terminalAnsiPalette'),
    settings.get('appearance.neutralColor'),
    settings.get('appearance.primaryColor'),
    oled,
    dim
  )
  for (const entry of _terminalRegistry.values()) {
    entry.term.options.theme = theme
    // Theme changes can shift font metrics indirectly (e.g. via cell-bg
    // antialiasing); re-fit so the PTY column count stays in sync with what
    // xterm is actually rendering.
    entry.refit?.()
  }
}

// ── Titlebar overlay color ────────────────────────────────────────────────

function titlebarBgHex(neutral: string, oled: boolean, dim: boolean): string {
  if (dim) return twHex(neutral, 950)
  if (oled) return '#000000'
  return twHex(neutral, 900)
}

/**
 * Paint the Electron titlebar overlay for the current appearance.
 *
 * Light mode is handled here rather than inside `titlebarBgHex` because dim and
 * OLED are refinements *of* dark — in light mode neither applies, so the branch
 * has to come before them rather than alongside.
 */
function applyTitleBarOverlay(neutral: string, oled: boolean, dim: boolean): void {
  if (isLightColorMode()) {
    window.api.setTitleBarOverlay(twHex(neutral, 50), twHex(neutral, 600))
    return
  }
  window.api.setTitleBarOverlay(titlebarBgHex(neutral, oled, dim), twHex(neutral, 400))
}

// ── Composable ────────────────────────────────────────────────────────────

/**
 * Central theme orchestrator. Call once in App.vue on mount.
 *
 * Watches appearance settings from the Pinia store and pushes changes to:
 *   1. Nuxt UI (runtime `appConfig.ui.colors`)
 *   2. CSS custom properties (`--ui-radius`, zoom)
 *   3. Electron titlebar overlay (neutral-900)
 *   4. Monaco (Match UI mode or selected theme) and xterm
 */
export function useThemeSync(): void {
  const settings = useSettingsStore()
  // `useAppConfig` is auto-imported by the Nuxt UI vite plugin (see auto-imports.d.ts)
  const appConfig = useAppConfig()

  // ── Primary color ───────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.primaryColor'),
    async (primary) => {
      appConfig.ui.colors.primary = primary
      await nextTick()
      await syncMonacoTheme()
      await syncEditorTheme()
      syncXtermTheme()
    },
    { immediate: true }
  )

  // ── Secondary color ─────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.secondaryColor'),
    (secondary) => {
      appConfig.ui.colors.secondary = secondary
    },
    { immediate: true }
  )

  // ── Neutral color ───────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.neutralColor'),
    async (neutral) => {
      appConfig.ui.colors.neutral = neutral

      // Titlebar reads directly from Tailwind palette — no CSS var timing issues
      const dim = settings.get('appearance.dimMode')
      const oled = settings.get('appearance.oledMode') && !dim
      applyTitleBarOverlay(neutral, oled, dim)

      await nextTick()
      await syncMonacoTheme()
      await syncEditorTheme()
      syncXtermTheme()
    },
    { immediate: true }
  )

  // ── OLED mode ──────────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.oledMode'),
    async (oled) => {
      // Dim takes precedence — only apply .oled class when dim is off
      const dim = settings.get('appearance.dimMode')
      const effectiveOled = oled && !dim
      document.documentElement.classList.toggle('oled', effectiveOled)

      // Re-sync titlebar
      const neutral = settings.get('appearance.neutralColor')
      applyTitleBarOverlay(neutral, effectiveOled, dim)

      await nextTick()
      await syncMonacoTheme()
      await syncEditorTheme()
      syncXtermTheme()
    },
    { immediate: true }
  )

  // ── Dim mode ───────────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.dimMode'),
    async (dim) => {
      document.documentElement.classList.toggle('dim', dim)
      // Dim suppresses OLED — sync the .oled class to match effective state
      const oledSetting = settings.get('appearance.oledMode')
      const effectiveOled = oledSetting && !dim
      document.documentElement.classList.toggle('oled', effectiveOled)

      const neutral = settings.get('appearance.neutralColor')
      applyTitleBarOverlay(neutral, effectiveOled, dim)

      await nextTick()
      await syncMonacoTheme()
      await syncEditorTheme()
      syncXtermTheme()
    },
    { immediate: true }
  )

  // ── Editor theme (Match UI toggle, syntax palette) ───────────────────────
  watch(
    [() => settings.get('appearance.editorMatchUI'), () => settings.get('editor.syntaxPalette')],
    async () => {
      await syncMonacoTheme()
      await syncEditorTheme()
    },
    { immediate: true }
  )

  // ── Color mode ──────────────────────────────────────────────────────────
  //
  // Every watcher above is a *settings* watcher, but the light/dark switch is
  // not a setting: `UColorModeSwitch` (and VueUse's `useColorMode` beneath it)
  // writes a class on `<html>` and touches Pinia not at all. Nothing was
  // listening, so the editor kept whichever variant it last computed.
  //
  // Observing the attribute rather than reaching for Nuxt UI's own composable
  // keeps this working for any source of the class — the switch today, a
  // persisted setting or an OS-level `system` mode later — and needs no import
  // from a package we only depend on transitively.
  //
  // The `oled` and `dim` watchers above write to this same attribute, so this
  // fires for them too; `syncEditorTheme`'s dedupe key absorbs the duplicate.
  const colorModeObserver = new MutationObserver(() => {
    void syncEditorTheme()
    applyTitleBarOverlay(
      settings.get('appearance.neutralColor'),
      settings.get('appearance.oledMode') && !settings.get('appearance.dimMode'),
      settings.get('appearance.dimMode')
    )
  })
  colorModeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class']
  })
  onScopeDispose(() => colorModeObserver.disconnect())

  // ── Terminal ANSI palette ────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.terminalAnsiPalette'),
    () => {
      syncXtermTheme()
    }
  )

  // ── UI font override ─────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.uiFont'),
    (font) => {
      document.documentElement.style.fontFamily = font
        ? `${font}, 'Nunito Sans Variable', sans-serif`
        : "'Nunito Sans Variable', sans-serif"
    },
    { immediate: true }
  )

  // ── UI font scale ────────────────────────────────────────────────────────
  const TW_FONT_SIZES: Record<string, { size: number; lh: number | null }> = {
    'text-xs': { size: 0.75, lh: 1 },
    'text-sm': { size: 0.875, lh: 1.25 },
    'text-base': { size: 1, lh: 1.5 },
    'text-lg': { size: 1.125, lh: 1.75 },
    'text-xl': { size: 1.25, lh: 1.75 },
    'text-2xl': { size: 1.5, lh: 2 },
    'text-3xl': { size: 1.875, lh: 2.25 },
    'text-4xl': { size: 2.25, lh: 2.5 },
    'text-5xl': { size: 3, lh: null },
    'text-6xl': { size: 3.75, lh: null },
    'text-7xl': { size: 4.5, lh: null },
    'text-8xl': { size: 6, lh: null },
    'text-9xl': { size: 8, lh: null }
  }

  watch(
    () => settings.get('appearance.uiFontScale'),
    (scale) => {
      const el = document.documentElement
      if (scale === 1) {
        for (const key of Object.keys(TW_FONT_SIZES)) {
          el.style.removeProperty(`--${key}`)
          el.style.removeProperty(`--${key}--line-height`)
        }
        el.style.removeProperty('--icon-scale')
      } else {
        for (const [key, { size, lh }] of Object.entries(TW_FONT_SIZES)) {
          el.style.setProperty(`--${key}`, `${size * scale}rem`)
          if (lh !== null) {
            el.style.setProperty(`--${key}--line-height`, `${lh * scale}rem`)
          }
        }
        el.style.setProperty('--icon-scale', String(scale))
      }
    },
    { immediate: true }
  )

  // ── Border radius ───────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.uiRadius'),
    (radius) => {
      document.documentElement.style.setProperty('--ui-radius', `${radius}rem`)
    },
    { immediate: true }
  )

  // ── UI scale ────────────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.uiScale'),
    (scale) => {
      ;(document.documentElement.style as unknown as { zoom: string }).zoom = String(scale)
    },
    { immediate: true }
  )
}
