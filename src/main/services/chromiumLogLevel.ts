// Chromium's native log level on Linux Wayland.
//
// Under Wayland (Hyprland at least), Chromium's compositor logs
// "Frame latency is negative" at ERROR level for every frame it presents with
// an early timestamp, so anything animating (a streaming chat, a spinner)
// floods stderr many times a second. It's an upstream timing quirk with
// nothing to act on, and Chromium can't filter one message, so on Wayland we
// raise its native threshold to FATAL. This only touches Chromium's own stderr
// lines (passed to the GPU and other child processes); Kleron's console and
// diagnostics.jsonl are unaffected.
//
// KLERON_CHROMIUM_LOGS=1 keeps Chromium's default level, e.g. to debug the GPU
// process. Electron-free so it can be unit-tested; index.ts applies the result
// as a command-line switch before app-ready.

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
