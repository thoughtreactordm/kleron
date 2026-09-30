// Linux safeStorage backend selection.
//
// Chromium picks safeStorage's Linux backend from the desktop environment and
// only recognises GNOME-family desktops (libsecret) and KDE (KWallet). Any
// other session — Hyprland, Sway, i3, niri — falls to `basic_text`, so
// encryption reports unavailable even with a running Secret Service
// (gnome-keyring, KeePassXC, KWallet's secretservicecompat).
//
// Outside KDE we force `gnome-libsecret`: that is what Chromium already picks
// on GNOME-family desktops, and an upgrade over `basic_text` everywhere else.
// With no Secret Service reachable Chromium still reports encryption
// unavailable, so SecretsService's plaintext fallback takes over as before.
// KDE is left alone — switching it off KWallet would orphan ciphertext
// already written under that backend.
//
// Electron-free so it can be unit-tested; index.ts applies the result as a
// command-line switch before app-ready (it has no effect after).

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
