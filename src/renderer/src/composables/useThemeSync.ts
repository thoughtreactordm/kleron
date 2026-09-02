import { watch, nextTick, onScopeDispose, ref } from 'vue'
import { useColorMode } from '@vueuse/core'

import type { Terminal } from '@xterm/xterm'
import type { ITheme } from '@xterm/xterm'
import { useSettingsStore } from '@renderer/stores/settings'
import { resolveAnsiPalette } from '@shared/settings/ansiPalettes'
import {
  COLOR_MODE_CACHE_KEY,
  preferenceToVueUseStore,
  type ResolvedColorMode
} from '@shared/settings/colorMode'
import { syncShikiTheme } from '@renderer/utils/shiki'
import { syncMarkdownTheme } from '@renderer/utils/markdown'
import { twHex, twRgba } from '@renderer/utils/cssColor'
import {
  buildEditorTheme,
  isLightColorMode,
  resolveVariant,
  setEditorTheme
} from '@renderer/codemirror/theme'

/**
 * Last resolved light/dark after settings + OS. Components that need to branch
 * (dim/OLED disabled in the settings tab, git graph lane contrast) read this
 * rather than probing the DOM, so they stay reactive.
 */
export const resolvedColorMode = ref<ResolvedColorMode>('dark')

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
  dim = false,
  isLight = false
): ITheme {
  const palette = resolveAnsiPalette(paletteId, isLight)

  if (isLight) {
    const background = twHex(neutral, 50)
    return {
      background,
      foreground: twHex(neutral, 800),
      cursor: twHex(primary, 600),
      cursorAccent: background,
      selectionBackground: twRgba(primary, 400, 0.35),
      ...palette
    }
  }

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
 * There is no toggle for this. The old `appearance.editorMatchUI` switch gated
 * a theme path that died with the previous engine and left this one running
 * unconditionally, so the
 * editor already always matched the UI; WS15-9 dropped the switch rather than
 * keep advertising a choice that was not one.
 */
function darkModifiers(settings: ReturnType<typeof useSettingsStore>): {
  dim: boolean
  oled: boolean
  light: boolean
} {
  const light = resolvedColorMode.value === 'light' || isLightColorMode()
  const dim = !light && settings.get('appearance.dimMode')
  const oled = !light && settings.get('appearance.oledMode') && !dim
  return { dim, oled, light }
}

async function syncEditorTheme(): Promise<void> {
  const settings = useSettingsStore()
  const { dim, oled, light } = darkModifiers(settings)
  const neutral = settings.get('appearance.neutralColor')
  const primary = settings.get('appearance.primaryColor')
  const paletteId = settings.get('editor.syntaxPalette')
  const variant = resolveVariant(oled, dim, light)

  const key = `${paletteId}|${variant}|${neutral}|${primary}`
  if (key === lastEditorThemeKey) return
  lastEditorThemeKey = key

  setEditorTheme(buildEditorTheme({ paletteId, variant, neutral, primary }))
  await syncShikiTheme(paletteId, variant, neutral)
  // The Shiki theme registration just changed underneath markdown-it.
  await syncMarkdownTheme()
}

// ── xterm sync ────────────────────────────────────────────────────────────

export function currentXtermTheme(): ITheme {
  const settings = useSettingsStore()
  const { dim, oled, light } = darkModifiers(settings)
  return buildXtermTheme(
    settings.get('appearance.terminalAnsiPalette'),
    settings.get('appearance.neutralColor'),
    settings.get('appearance.primaryColor'),
    oled,
    dim,
    light
  )
}

export function syncXtermTheme(): void {
  const theme = currentXtermTheme()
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
  if (resolvedColorMode.value === 'light' || isLightColorMode()) {
    window.api.setTitleBarOverlay(twHex(neutral, 50), twHex(neutral, 600))
    return
  }
  window.api.setTitleBarOverlay(titlebarBgHex(neutral, oled, dim), twHex(neutral, 400))
}

function applyDimOledClasses(settings: ReturnType<typeof useSettingsStore>): void {
  const { dim, oled } = darkModifiers(settings)
  document.documentElement.classList.toggle('dim', dim)
  document.documentElement.classList.toggle('oled', oled)
}

function cacheColorModePreference(preference: string): void {
  try {
    localStorage.setItem(COLOR_MODE_CACHE_KEY, preference)
  } catch {
    // Private mode / storage blocked — the next launch flashes the default dark class.
  }
}

// ── Composable ────────────────────────────────────────────────────────────

/**
 * Central theme orchestrator. Call once in App.vue on mount.
 *
 * Watches appearance settings from the Pinia store and pushes changes to:
 *   1. Nuxt UI (runtime `appConfig.ui.colors`)
 *   2. CSS custom properties (`--ui-radius`, zoom)
 *   3. Electron titlebar overlay
 *   4. `dark`/`light` class via VueUse (driven by `appearance.colorMode`)
 *   5. CodeMirror (plus Shiki/markdown previews) and xterm
 */
export function useThemeSync(): void {
  const settings = useSettingsStore()
  // `useAppConfig` is auto-imported by the Nuxt UI vite plugin (see auto-imports.d.ts)
  const appConfig = useAppConfig()

  // VueUse owns the `dark`/`light` class. Persistence is ours (`appearance.colorMode`
  // + the kleron-color-mode cache) — passing `storageKey: null` stops VueUse
  // writing a second source of truth into localStorage.
  const vueUseColorMode = useColorMode({
    initialValue: 'dark',
    storageKey: null
  })

  function applyResolvedAppearance(): void {
    const { dim, oled } = darkModifiers(settings)
    applyDimOledClasses(settings)
    applyTitleBarOverlay(settings.get('appearance.neutralColor'), oled, dim)
    void syncEditorTheme()
    syncXtermTheme()
  }

  // ── Primary color ───────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.primaryColor'),
    async (primary) => {
      appConfig.ui.colors.primary = primary
      await nextTick()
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
      const { dim, oled } = darkModifiers(settings)
      applyTitleBarOverlay(neutral, oled, dim)

      await nextTick()
      await syncEditorTheme()
      syncXtermTheme()
    },
    { immediate: true }
  )

  // ── Color mode (system / light / dark) ──────────────────────────────────
  watch(
    () => settings.get('appearance.colorMode'),
    (preference) => {
      vueUseColorMode.store.value = preferenceToVueUseStore(preference)
      cacheColorModePreference(preference)
      resolvedColorMode.value = vueUseColorMode.state.value
      void window.api.setNativeColorMode(preference)
      applyResolvedAppearance()
    },
    { immediate: true }
  )

  watch(
    () => vueUseColorMode.state.value,
    (resolved) => {
      resolvedColorMode.value = resolved
      applyResolvedAppearance()
    }
  )

  // ── OLED mode ──────────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.oledMode'),
    async () => {
      applyResolvedAppearance()
      await nextTick()
    },
    { immediate: true }
  )

  // ── Dim mode ───────────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.dimMode'),
    async () => {
      applyResolvedAppearance()
      await nextTick()
    },
    { immediate: true }
  )

  // ── Editor theme (syntax palette) ────────────────────────────────────────
  watch(
    () => settings.get('editor.syntaxPalette'),
    async () => {
      await syncEditorTheme()
    },
    { immediate: true }
  )

  // ── Color mode class observer ──────────────────────────────────────────
  //
  // VueUse writes `dark`/`light` on `<html>` (including when the OS flips
  // under `system`). Observing the class keeps editor / titlebar / xterm in
  // lockstep without importing Nuxt UI's color-mode wrapper. Dim and OLED
  // write this same attribute, so the editor dedupe key absorbs duplicates.
  const colorModeObserver = new MutationObserver(() => {
    resolvedColorMode.value = isLightColorMode() ? 'light' : 'dark'
    const { dim, oled } = darkModifiers(settings)
    applyDimOledClasses(settings)
    void syncEditorTheme()
    applyTitleBarOverlay(settings.get('appearance.neutralColor'), oled, dim)
    syncXtermTheme()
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
