import { watch, nextTick } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'

// ── CSS utility ───────────────────────────────────────────────────────────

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

function rgbToHex(rgb: string): string | null {
  const m = rgb.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (!m) return null
  const r = parseInt(m[1], 10).toString(16).padStart(2, '0')
  const g = parseInt(m[2], 10).toString(16).padStart(2, '0')
  const b = parseInt(m[3], 10).toString(16).padStart(2, '0')
  return `#${r}${g}${b}`
}

// ── Downstream stubs (filled in by later workstreams) ─────────────────────

/** WS-B-3: Generate and apply a Monaco theme derived from the UI palette. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function syncMonacoTheme(_primary: string, _neutral: string): void {
  // Implemented in WS-B-3
}

/** WS-B-2: Apply an xterm ITheme derived from the current UI CSS variables. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function syncXtermTheme(_primary: string, _neutral: string): void {
  // Implemented in WS-B-2
}

// ── Composable ────────────────────────────────────────────────────────────

/**
 * Central theme orchestrator. Call once in App.vue on mount.
 *
 * Watches appearance settings from the Pinia store and pushes changes to:
 *   1. Nuxt UI (runtime `appConfig.ui.colors`)
 *   2. CSS custom properties (`--ui-radius`, zoom)
 *   3. Electron titlebar overlay (neutral-900)
 *   4. Monaco (WS-B-3 stub) and xterm (WS-B-2 stub)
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
      syncMonacoTheme(primary, settings.get('appearance.neutralColor'))
      syncXtermTheme(primary, settings.get('appearance.neutralColor'))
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

      syncMonacoTheme(settings.get('appearance.primaryColor'), neutral)
      syncXtermTheme(settings.get('appearance.primaryColor'), neutral)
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
