import { watch, nextTick } from 'vue'
import type { Terminal } from 'xterm'
import type { ITheme } from 'xterm'
import { useSettingsStore } from '@renderer/stores/settings'
import { ANSI_PALETTES } from '@shared/settings/ansiPalettes'
import { applyMatchUITheme, applyMonacoTheme } from '@renderer/monaco'

// ── CSS utilities ──────────────────────────────────────────────────────────

/**
 * Resolve a CSS custom property to a hex color string by mounting a throwaway
 * element, reading back the computed `color` value (Chromium resolves the full
 * oklch → RGB chain), and converting to hex.
 */
function resolveColorVarToHex(cssVar: string): string | null {
  try {
    const el = document.createElement('div')
    el.style.cssText = `display:none;color:var(${cssVar})`
    document.body.appendChild(el)
    const rgb = getComputedStyle(el).color
    document.body.removeChild(el)
    return rgbToHex(rgb)
  } catch {
    return null
  }
}

function resolveColorVarToRgba(cssVar: string, alpha: number): string | null {
  try {
    const el = document.createElement('div')
    el.style.cssText = `display:none;color:var(${cssVar})`
    document.body.appendChild(el)
    const rgb = getComputedStyle(el).color
    document.body.removeChild(el)
    const m = rgb.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)
    if (!m) return null
    return `rgba(${m[1]},${m[2]},${m[3]},${alpha})`
  } catch {
    return null
  }
}

function rgbToHex(rgb: string): string | null {
  const m = rgb.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (!m) return null
  const r = parseInt(m[1], 10).toString(16).padStart(2, '0')
  const g = parseInt(m[2], 10).toString(16).padStart(2, '0')
  const b = parseInt(m[3], 10).toString(16).padStart(2, '0')
  return `#${r}${g}${b}`
}

// ── xterm Terminal registry ────────────────────────────────────────────────

/** Live xterm Terminal instances keyed by terminal tab ID. */
const _terminalRegistry = new Map<string, Terminal>()

/** Register an xterm Terminal so it receives theme updates. */
export function registerTerminal(id: string, term: Terminal): void {
  _terminalRegistry.set(id, term)
}

/** Remove a terminal from the theme registry (called on unmount). */
export function unregisterTerminal(id: string): void {
  _terminalRegistry.delete(id)
}

// ── xterm theme builder ────────────────────────────────────────────────────

/**
 * Build an xterm ITheme by reading resolved Nuxt UI CSS variables and merging
 * in the requested ANSI palette preset.
 *
 * Must be called after CSS variables have been applied (e.g. after nextTick
 * following an appConfig color change).
 */
export function buildXtermTheme(paletteId: string): ITheme {
  const palette = ANSI_PALETTES[paletteId] ?? ANSI_PALETTES['default']

  const background = resolveColorVarToHex('--ui-color-neutral-900') ?? '#1c1917'
  const foreground = resolveColorVarToHex('--ui-color-neutral-100') ?? '#f5f5f4'
  const cursor = resolveColorVarToHex('--ui-color-primary-400') ?? '#fbbf24'
  const selectionBackground =
    resolveColorVarToRgba('--ui-color-primary-800', 0.5) ?? 'rgba(120,53,15,0.5)'

  return {
    background,
    foreground,
    cursor,
    cursorAccent: background,
    selectionBackground,
    ...palette
  }
}

// ── Monaco sync ───────────────────────────────────────────────────────────

/**
 * Apply the correct Monaco theme based on the current editorMatchUI setting.
 * - Match UI on  → generate + apply derived theme from current CSS vars
 * - Match UI off → apply the user's selected community/built-in theme
 *
 * Must be called after CSS variables have been applied (e.g. after nextTick).
 */
async function syncMonacoTheme(): Promise<void> {
  const settings = useSettingsStore()
  if (settings.get('appearance.editorMatchUI')) {
    applyMatchUITheme()
  } else {
    await applyMonacoTheme(settings.get('editor.theme'))
  }
}

// ── xterm sync ────────────────────────────────────────────────────────────

/**
 * Rebuild the xterm theme from current CSS variables and push it to all
 * registered Terminal instances.
 */
export function syncXtermTheme(): void {
  const settings = useSettingsStore()
  const paletteId = settings.get('appearance.terminalAnsiPalette')
  const theme = buildXtermTheme(paletteId)
  for (const term of _terminalRegistry.values()) {
    term.options.theme = theme
  }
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
      syncXtermTheme()
    },
    { immediate: true }
  )

  // ── Neutral color ───────────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.neutralColor'),
    async (neutral) => {
      appConfig.ui.colors.neutral = neutral
      await nextTick()

      // Sync Electron titlebar to neutral-900 (Windows/Linux only)
      const hex = resolveColorVarToHex('--ui-color-neutral-900')
      if (hex) {
        window.api.setTitleBarOverlay(hex)
      }

      await syncMonacoTheme()
      syncXtermTheme()
    },
    { immediate: true }
  )

  // ── Monaco Match UI toggle ───────────────────────────────────────────────
  watch(
    () => settings.get('appearance.editorMatchUI'),
    async () => {
      await nextTick()
      await syncMonacoTheme()
    }
  )

  // ── Terminal ANSI palette ────────────────────────────────────────────────
  watch(
    () => settings.get('appearance.terminalAnsiPalette'),
    () => {
      syncXtermTheme()
    }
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
