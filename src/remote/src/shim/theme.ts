/**
 * Putting the desktop's theme on the phone (spec-kleron-remote §3.5, D14's
 * "looks like Kleron" goal).
 *
 * Not a second theme system: it reuses `selectTheme` from `@shared/theme`, the
 * same resolver main and the renderer both call, and `applyTheme` from the
 * renderer. What it replaces is only `useThemeSync`, which the phone cannot
 * use — that composable also drives xterm, CodeMirror and Shiki, none of which
 * the mobile shell mounts, and reads a settings *store* this client has no
 * reason to stand up.
 *
 * The theme comes from the desktop over `settings:getAll`, which is on the read
 * allowlist, so the phone matches whatever the desktop is wearing, and follows
 * it when it changes.
 */
import { parseOverrides, selectTheme } from '@shared/theme'
import { SETTINGS_DEFAULTS } from '@shared/settings'
import { applyTheme } from '@renderer/theme/applyTheme'
import { applyCustomCss, CUSTOM_CSS_KEYS } from '@renderer/theme/customCss'
import { applyPolish, POLISH_GLASS_KEYS, POLISH_KEYS } from '@renderer/theme/polish'
import type { SettingsSchema } from '@shared/settings'

/** What `prefers-color-scheme` says, for a `system` preference. */
function systemPrefersDark(): boolean {
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true
}

function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

function settingOr<K extends keyof SettingsSchema>(
  settings: Partial<SettingsSchema>,
  key: K
): SettingsSchema[K] {
  return settings[key] ?? SETTINGS_DEFAULTS[key]
}

function applyFrom(settings: Partial<SettingsSchema>): void {
  // The schema's own defaults stand in for anything the desktop hasn't sent,
  // so an unpaired phone shows what a fresh desktop install shows (dark)
  // rather than whatever a bare `??` here happened to pick.
  const preference = settings['appearance.colorMode'] ?? SETTINGS_DEFAULTS['appearance.colorMode']
  const mode =
    preference === 'system'
      ? systemPrefersDark()
        ? 'dark'
        : 'light'
      : (preference as 'dark' | 'light')

  const theme = selectTheme({
    themeId: settings['theme.name'] ?? SETTINGS_DEFAULTS['theme.name'],
    mode,
    darkSurface: settings['theme.darkSurface'],
    // The same validation gate the desktop puts between what is on disk and
    // the resolver. The system-accent and Noctalia layers are desktop-only:
    // both read the host OS, and the host here is a phone.
    overrides: parseOverrides(settings['theme.overrides']),
    reducedMotion: prefersReducedMotion()
  })

  applyTheme(theme)
  // The two layers `useThemeSync` applies on top of the tokens, from the same
  // settings the desktop reads them from. `glassWindow` is false because a
  // phone has no window behind the page to see through (`shim/sync.ts` answers
  // `window:glassBacking` the same way).
  applyPolish(
    {
      depth: settingOr(settings, POLISH_KEYS.depth),
      sheen: settingOr(settings, POLISH_KEYS.sheen),
      glass: settingOr(settings, POLISH_KEYS.glass),
      glassCanvas: settingOr(settings, POLISH_GLASS_KEYS.canvas),
      glassCanvasOpacity: settingOr(settings, POLISH_GLASS_KEYS.canvasOpacity)
    },
    document.documentElement,
    { glassWindow: false }
  )
  applyCustomCss(
    settingOr(settings, CUSTOM_CSS_KEYS.enabled),
    settingOr(settings, CUSTOM_CSS_KEYS.css)
  )
  // `applyTheme` deliberately does not touch the class — VueUse owns it on the
  // desktop, and here nothing else does.
  const root = document.documentElement
  root.classList.toggle('dark', mode === 'dark')
  root.classList.toggle('light', mode === 'light')
}

/**
 * Kleron's default theme, applied before anything else.
 *
 * The pairing screen renders before there is a desktop to ask, and a screen
 * with no tokens set falls back to the browser's own defaults — white, Times
 * New Roman, nothing like Kleron. The default standing in until the desktop's
 * own theme arrives is the same one a fresh desktop install shows.
 */
export function applyDefaultTheme(): void {
  applyFrom({})
}

/**
 * Apply the desktop's theme now, and again whenever it changes.
 *
 * Returns the unsubscribe. A failure to read settings is not fatal: the
 * client's own `class="dark"` default is a readable Kleron dark theme, so a
 * phone that can't read the desktop's preference looks plain rather than broken.
 */
export async function followDesktopTheme(): Promise<() => void> {
  const settings = (await window.api.settingsGetAll()) as Partial<SettingsSchema>
  applyFrom(settings)
  return window.api.onSettingsChanged((next) => applyFrom(next as Partial<SettingsSchema>))
}
