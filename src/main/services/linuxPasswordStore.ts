// `safeStorage` encrypts on Linux only with a backend Chromium picks by desktop: anything but
// GNOME-family and KDE falls to `basic_text`. Outside KDE this forces `gnome-libsecret`; switching
// KDE off KWallet would orphan ciphertext. Must be set before app-ready.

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
