// ---------------------------------------------------------------------------
// Keyboard-shortcut matching (Nuxt UI `defineShortcuts` format)
// ---------------------------------------------------------------------------
// Shared between App.vue's global capture-phase dispatcher and panel-scoped
// handlers (e.g. WikiPanel's back/forward). Bindings use underscore notation
// (`ctrl_shift_p`, `alt_arrowleft`); user overrides live in `settings.shortcuts`.
// ---------------------------------------------------------------------------

/** Physical-key fallback (`e.code` → bare key) for Shift-shifted punctuation. */
export function keyFromCode(code: string): string {
  const c = code.toLowerCase()
  if (c.startsWith('key')) return c.slice(3)
  if (c.startsWith('digit')) return c.slice(5)
  const map: Record<string, string> = {
    period: '.',
    comma: ',',
    slash: '/',
    semicolon: ';',
    quote: "'",
    bracketleft: '[',
    bracketright: ']',
    backslash: '\\',
    minus: '-',
    equal: '=',
    backquote: '`',
    space: ' ',
    backspace: 'backspace',
    enter: 'enter',
    tab: 'tab',
    escape: 'escape'
  }
  return map[c] ?? c
}

/** True when `e` matches `shortcut` (Nuxt UI underscore format). */
export function matchesNuxtShortcut(e: KeyboardEvent, shortcut: string): boolean {
  if (!shortcut) return false
  const parts = shortcut.toLowerCase().split('_')
  const key = parts.pop()!
  const mods = new Set(parts)
  const isMac = /Mac/.test(navigator.platform)
  if ((isMac ? e.metaKey : e.ctrlKey) !== mods.has('ctrl')) return false
  if (e.shiftKey !== mods.has('shift')) return false
  if (e.altKey !== mods.has('alt')) return false
  if (e.key.toLowerCase() === key) return true
  // Shift changes punctuation characters (e.g. Shift+. → >) and on macOS the
  // Option key rewrites most keys (Option+= → ≠, Option+1 → ¡), so fall back
  // to the physical key via e.code when either modifier is held.
  if (mods.has('shift') || mods.has('alt')) return keyFromCode(e.code) === key
  return false
}
