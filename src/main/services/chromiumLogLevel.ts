// Raises Chromium's log level to FATAL on Linux Wayland, where its compositor logs a harmless
// "Frame latency is negative" at ERROR per frame. Set before app-ready in index.ts. Touches only
// Chromium's stderr. KLERON_CHROMIUM_LOGS=1 keeps the default.

/** Chromium's `--log-level` for FATAL only (0 INFO, 1 WARNING, 2 ERROR, 3 FATAL). */
const FATAL_ONLY = '3'

function isWaylandSession(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.WAYLAND_DISPLAY) || env.XDG_SESSION_TYPE === 'wayland'
}

/**
 * The `--log-level` value to apply, or null to leave Chromium's default.
 * Callers must skip this when the user passed `--log-level`, or forced X11
 * with `--ozone-platform=x11` (the noise is Wayland-only).
 */
export function chromiumLogLevelOverride(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): string | null {
  if (platform !== 'linux') return null
  if (env.KLERON_CHROMIUM_LOGS === '1') return null
  if (!isWaylandSession(env)) return null
  return FATAL_ONLY
}
