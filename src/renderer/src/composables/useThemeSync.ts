import { isLinux } from '@shared/platform'
import { watch, onScopeDispose, ref, shallowRef } from 'vue'
import { useColorMode, useDevicePixelRatio, useMediaQuery, useThrottleFn } from '@vueuse/core'

import type { Terminal } from '@xterm/xterm'
import type { ITheme } from '@xterm/xterm'
import { useSettingsStore } from '@renderer/stores/settings'
import { resolveAnsiPalette } from '@shared/settings/ansiPalettes'
import {
  COLOR_MODE_CACHE_KEY,
  preferenceToVueUseStore,
  type ResolvedColorMode
} from '@shared/settings/colorMode'
import {
  DEFAULT_THEME_ID,
  hexToRgba,
  parseOverrides,
  selectTheme,
  themeHex,
  windowChrome,
  type SelectedTheme
} from '@shared/theme'
import { loadShikiTheme, publishShikiTheme } from '@renderer/utils/shiki'
import { syncMarkdownTheme } from '@renderer/utils/markdown'
import {
  isLightColorMode,
  resolveVariant,
  selectEditorTheme
} from '@renderer/codemirror/theme/selection'
import type { ThemeVariant } from '@renderer/codemirror/theme/roles'
import {
  syncsDesktopPalette,
  withNoctaliaColors,
  type NoctaliaStatus
} from '@shared/theme/noctalia'
import { withSystemAccent } from '@shared/theme/systemAccent'
import { notifyError } from '@renderer/utils/notifyError'
import { applyTheme } from '@renderer/theme/applyTheme'
import { applyCustomCss, CUSTOM_CSS_KEYS } from '@renderer/theme/customCss'
import { applyPolish, POLISH_GLASS_KEYS, POLISH_KEYS } from '@renderer/theme/polish'
import { hairlinePx } from '@renderer/composables/useTabJoin'

/** Desktop palette snapshot shared by theme application and the Appearance control. */
export const noctaliaStatus = shallowRef<NoctaliaStatus | null>(null)

/** The OS accent while `theme.systemAccent` is on; null when off or not reported. */
export const systemAccent = shallowRef<string | null>(null)

/**
 * Last resolved light/dark after settings + OS. Components that need to branch
 * (the git graph's lane contrast, the settings tab) read this rather than
 * probing the DOM, so they stay reactive.
 */
export const resolvedColorMode = ref<ResolvedColorMode>('dark')

/**
 * The theme currently painted — every token resolved for the current mode,
 * dark-surface choice and overrides. The token editor reads effective values
 * and contrast from here rather than resolving a second time.
 */
export const currentTheme = shallowRef<SelectedTheme>(
  selectTheme({ themeId: DEFAULT_THEME_ID, mode: 'dark' })
)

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
 * Build an xterm ITheme from the resolved theme and merge in the requested
 * ANSI palette preset. The chrome is the same `surface.base` / `text.base` the
 * editor and the panels use, so the terminal and the tab around it read as one
 * surface in every theme.
 */
export function buildXtermTheme(theme: SelectedTheme, paletteId: string): ITheme {
  const isLight = theme.mode === 'light'
  const hex = themeHex(theme.resolved.tokens)
  const background = hex.token('surface.base')

  return {
    background,
    foreground: hex.token('text.base'),
    cursor: hex.token('accent.primary'),
    cursorAccent: background,
    selectionBackground: isLight
      ? hexToRgba(hex.step('primary', 400), 0.35)
      : hexToRgba(hex.step('primary', 800), 0.5),
    ...resolveAnsiPalette(paletteId, isLight)
  }
}

// ── CodeMirror sync ───────────────────────────────────────────────────────

/** The syntax-palette variant for the theme currently painted. */
function currentVariant(): ThemeVariant {
  const settings = useSettingsStore()
  return resolveVariant(currentTheme.value.mode, settings.get('theme.darkSurface'))
}

/** Last applied editor theme, so a no-op repaint does not rebuild three engines. */
let lastEditorThemeKey = ''

/**
 * Push the derived theme to every live CodeMirror view, then to Shiki and
 * markdown so inline previews match. All three read the same resolved tokens
 * and the same curated syntax palette, so "the editor and the chat block
 * agree" is structural rather than something we maintain by hand.
 *
 * Deduplicated because `syncMarkdownTheme` re-registers a markdown-it plugin
 * each time it runs.
 */
async function syncEditorTheme(): Promise<void> {
  const settings = useSettingsStore()
  const theme = currentTheme.value
  const paletteId = settings.get('editor.syntaxPalette')
  const variant = currentVariant()

  const key = `${paletteId}|${variant}|${[...theme.resolved.cssVars.values()].join()}`
  if (key === lastEditorThemeKey) return
  lastEditorThemeKey = key

  const tokens = theme.resolved.tokens
  selectEditorTheme({ paletteId, variant, tokens })
  const shikiTheme = await loadShikiTheme(paletteId, variant, tokens)
  // Re-register markdown-it before publishing: consumers re-render on publish,
  // and must not cache HTML still drawn with the previous theme.
  await syncMarkdownTheme(shikiTheme)
  publishShikiTheme(shikiTheme)
}

// ── xterm sync ────────────────────────────────────────────────────────────

export function currentXtermTheme(): ITheme {
  const settings = useSettingsStore()
  return buildXtermTheme(currentTheme.value, settings.get('appearance.terminalAnsiPalette'))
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

/** Paint the Electron titlebar overlay from the same resolved surface as the header. */
function applyTitleBarOverlay(): void {
  const chrome = windowChrome(currentTheme.value.resolved)
  window.api.setTitleBarOverlay(chrome.titlebar, chrome.titlebarSymbol)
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
 * Central theme orchestrator. Call once per window (App.vue, PopoutShell).
 *
 * Ownership is split rather than taken. VueUse owns the `dark`/`light` class
 * and the system query; `appearance.colorMode` owns persistence; the token
 * layer owns which colours a mode resolves to. From the theme inputs — mode,
 * `theme.name`, `theme.darkSurface`, `theme.overrides` and the OS
 * reduced-motion preference — this resolves one theme and pushes it to:
 *   1. CSS custom properties (`applyTheme` → `bridge.css` → Nuxt UI / Tailwind)
 *   2. The Electron titlebar overlay
 *   3. CodeMirror (plus Shiki/markdown previews) and xterm
 */
export function useThemeSync(): void {
  const settings = useSettingsStore()

  // VueUse owns the `dark`/`light` class. Persistence is ours (`appearance.colorMode`
  // + the kleron-color-mode cache) — passing `storageKey: null` stops VueUse
  // writing a second source of truth into localStorage.
  const vueUseColorMode = useColorMode({
    initialValue: 'dark',
    storageKey: null
  })

  // Until main reports the Noctalia palette, a repaint would resolve the theme
  // without it and briefly paint the un-tinted base theme over the cached vars
  // index.html replayed. Hold repaints for that first round trip instead.
  const noctaliaPending = ref(isLinux())

  if (isLinux()) {
    let disposed = false
    let receivedUpdate = false
    let lastError = ''
    const update = (status: NoctaliaStatus): void => {
      noctaliaPending.value = false
      noctaliaStatus.value = status
      if (status.state === 'error' && status.message !== lastError) {
        notifyError({ title: 'Desktop color sync failed', description: status.message })
      }
      lastError = status.state === 'error' ? status.message : ''
    }
    const unsubscribe = window.api.onNoctaliaChanged((status) => {
      receivedUpdate = true
      update(status)
    })
    window.api
      .noctaliaStatus()
      .then((status) => {
        if (!disposed && !receivedUpdate) update(status)
      })
      .catch((error) => {
        noctaliaPending.value = false
        if (!disposed) notifyError({ title: 'Could not read desktop color sync status', error })
      })
    onScopeDispose(() => {
      disposed = true
      unsubscribe()
    })
  }

  // Held like the Noctalia palette: repainting before main reports the accent
  // would flash the theme's own primary over the cached vars.
  const systemAccentPending = ref(true)
  {
    let disposed = false
    let receivedUpdate = false
    const unsubscribe = window.api.onSystemAccentChanged((accent) => {
      receivedUpdate = true
      systemAccentPending.value = false
      systemAccent.value = accent
    })
    window.api
      .systemAccent()
      .then((accent) => {
        if (disposed || receivedUpdate) return
        systemAccentPending.value = false
        systemAccent.value = accent
      })
      .catch((error) => {
        systemAccentPending.value = false
        if (!disposed) notifyError({ title: 'Could not read the system accent color', error })
      })
    onScopeDispose(() => {
      disposed = true
      unsubscribe()
    })
  }

  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

  /*
   * Everything outside the CSS variables follows on a throttle: the titlebar
   * IPC, CodeMirror plus Shiki and markdown re-registration, and xterm with a
   * refit. The leading call keeps a theme switch instant. During a colour
   * drag, the window repaints every frame through the variables, and these
   * catch up a few times a second plus once when the drag stops. Rebuilding
   * them on every pointer move was most of the picker's lag.
   */
  const syncDependents = useThrottleFn(
    () => {
      applyTitleBarOverlay()
      void syncEditorTheme()
      syncXtermTheme()
    },
    150,
    true,
    true
  )

  function repaint(): void {
    if (noctaliaPending.value && syncsDesktopPalette(settings.get('theme.colorSource'))) return
    if (systemAccentPending.value && settings.get('theme.systemAccent')) return
    currentTheme.value = selectTheme({
      themeId: settings.get('theme.name'),
      mode: resolvedColorMode.value,
      darkSurface: settings.get('theme.darkSurface'),
      // One validation gate between whatever is on disk and the resolver.
      // Noctalia goes last: while syncing, it owns every color, primary included.
      overrides: withNoctaliaColors(
        withSystemAccent(parseOverrides(settings.get('theme.overrides')), systemAccent.value),
        syncsDesktopPalette(settings.get('theme.colorSource'))
          ? (noctaliaStatus.value?.palette ?? null)
          : null,
        resolvedColorMode.value
      ),
      reducedMotion: reducedMotion.value
    })
    applyTheme(currentTheme.value)
    void syncDependents()
  }

  // ── Polish (spec-themes-2 TH5) ─────────────────────────────────────────
  watch(
    () => ({
      depth: settings.get(POLISH_KEYS.depth),
      sheen: settings.get(POLISH_KEYS.sheen),
      glass: settings.get(POLISH_KEYS.glass),
      glassCanvas: settings.get(POLISH_GLASS_KEYS.canvas),
      glassCanvasOpacity: settings.get(POLISH_GLASS_KEYS.canvasOpacity)
    }),
    (flags) => applyPolish(flags),
    { immediate: true }
  )

  // ── Custom CSS override layer (spec-themes-2 TH4) ──────────────────────
  // Injected last in <head> (after base tokens and polish.css) and cleared
  // immediately when `theme.customCssEnabled` is toggled off.
  watch(
    () => [settings.get(CUSTOM_CSS_KEYS.enabled), settings.get(CUSTOM_CSS_KEYS.css)] as const,
    ([enabled, css]) => applyCustomCss(enabled, css),
    { immediate: true }
  )

  // ── Color mode (system / light / dark) ──────────────────────────────────
  watch(
    () => settings.get('appearance.colorMode'),
    (preference) => {
      vueUseColorMode.store.value = preferenceToVueUseStore(preference)
      cacheColorModePreference(preference)
      window.api.setNativeColorMode(preference).catch((err: unknown) => {
        // Native menus and dialogs keep the old mode; the app itself already switched.
        console.warn('[theme] could not set the native color mode', err, { preference })
      })
    },
    { immediate: true }
  )

  watch(
    () => vueUseColorMode.state.value,
    (resolved) => {
      resolvedColorMode.value = resolved
    },
    { immediate: true }
  )

  // ── Color mode class observer ──────────────────────────────────────────
  //
  // VueUse writes `dark`/`light` on `<html>` (including when the OS flips
  // under `system`). Observing the class keeps the resolved mode in lockstep
  // with what Nuxt UI is actually rendering.
  const colorModeObserver = new MutationObserver(() => {
    const mode = isLightColorMode() ? 'light' : 'dark'
    if (resolvedColorMode.value !== mode) resolvedColorMode.value = mode
  })
  colorModeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class']
  })
  onScopeDispose(() => colorModeObserver.disconnect())

  // ── The theme ───────────────────────────────────────────────────────────
  //
  // Live preview is this and nothing else: every input is reactive, so writing
  // an override repaints on the next tick. There is no apply step.
  watch(
    () => [
      resolvedColorMode.value,
      settings.get('theme.name'),
      settings.get('theme.colorSource'),
      noctaliaStatus.value?.palette,
      noctaliaPending.value,
      systemAccent.value,
      systemAccentPending.value,
      settings.get('theme.darkSurface'),
      settings.get('theme.overrides'),
      reducedMotion.value
    ],
    repaint,
    { immediate: true, deep: true }
  )

  // ── Editor syntax palette / terminal ANSI palette ───────────────────────
  watch(
    () => settings.get('editor.syntaxPalette'),
    () => void syncEditorTheme()
  )

  watch(
    () => settings.get('appearance.terminalAnsiPalette'),
    () => syncXtermTheme()
  )

  // ── Device hairline ─────────────────────────────────────────────────────
  //
  // `--kleron-hairline` is one rendered border stroke in CSS px (`hairlinePx`):
  // 1px at 100%/200%, 0.8px at 125%, 0.667px at 150%. Chromium snaps border
  // widths to whole device pixels but not offsets, so the tab chrome's
  // translates, insets and margins use this unit to land on the borders they
  // cover at fractional OS scales and UI Scale zoom steps. Rounded up at the
  // fourth decimal so a doubled hairline used as a border width (0.6666… × 2 at
  // 150%) cannot land a hair under two device pixels and floor to one.
  const { pixelRatio } = useDevicePixelRatio()
  watch(
    pixelRatio,
    (dpr) => {
      const hairline = Math.ceil(hairlinePx(dpr) * 1e4) / 1e4
      document.documentElement.style.setProperty('--kleron-hairline', `${hairline}px`)
    },
    { immediate: true }
  )

  // UI scale (`appearance.uiScale`) is not applied here: it is the window's
  // Chromium page zoom, owned by the main process (see main/window/appZoom.ts).
}
