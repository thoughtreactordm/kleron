// Chromium recognises only GNOME-family and KDE desktops; others fall to `basic_text`. Outside KDE
// this forces `gnome-libsecret`, and KDE is left alone since switching off KWallet orphans
// ciphertext. With no Secret Service the plaintext fallback applies. Must be set before app-ready.

function isKdeSession(env: NodeJS.ProcessEnv): boolean {
  const desktops = (env.XDG_CURRENT_DESKTOP ?? '').toLowerCase().split(':')
  if (desktops.includes('kde')) return true
  const session = (env.DESKTOP_SESSION ?? '').toLowerCase()
  if (session.startsWith('kde') || session.startsWith('plasma')) return true
  return Boolean(env.KDE_FULL_SESSION)
}

/**
 * The `--password-store` value to apply, or null to leave Chromium's own
 * choice. Callers must skip this when the user passed `--password-store`.
 */
export function linuxPasswordStoreOverride(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv
): string | null {
  if (platform !== 'linux') return null
  if (isKdeSession(env)) return null
  return 'gnome-libsecret'
}
