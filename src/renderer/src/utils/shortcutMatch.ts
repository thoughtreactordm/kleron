// Turns KeyboardEvents into bindings and matches them against underscore-notation shortcuts
// (`ctrl_shift_p`, `raw_ctrl_\``, `alt_arrowleft`). Shared by App capture and bubble dispatch,
// panel handlers and Settings → Keyboard Shortcuts recording.

import { isMac } from '@shared/platform'
import { parseShortcutSegment } from '@shared/shortcuts'

const MODIFIER_KEYS = new Set(['control', 'shift', 'alt', 'meta'])

/** Physical-key fallback (`e.code` → bare key) for Shift/Option-rewritten keys. */
export function keyFromCode(code: string): string {
  const c = code.toLowerCase()
  if (!c) return ''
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
    space: 'space',
    backspace: 'backspace',
    delete: 'delete',
    enter: 'enter',
    tab: 'tab',
    escape: 'escape'
  }
  return map[c] ?? c
}

export function isModifierOnlyEvent(e: KeyboardEvent): boolean {
  return MODIFIER_KEYS.has(e.key.toLowerCase())
}

export function isTextInputTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.isContentEditable === true ||
    el.getAttribute?.('contenteditable') === 'plaintext-only'
  )
}

function normalizeEventKey(e: KeyboardEvent): string {
  const key = e.key.toLowerCase()
  return key === ' ' ? 'space' : key
}

/**
 * Converts a KeyboardEvent to one binding segment (`ctrl`, `raw_ctrl`, `alt`, `shift`, plus key),
 * or `''` for bare modifiers. On macOS Cmd records as `ctrl` and Control as `raw_ctrl`. With Alt
 * or Shift held it reads `e.code`, so Option dead keys and shifted punctuation stay stable.
 */
export function keyboardEventToBinding(e: KeyboardEvent): string {
  const rawKey = normalizeEventKey(e)
  if (!rawKey || MODIFIER_KEYS.has(rawKey)) return ''

  const parts: string[] = []
  if (isMac()) {
    if (e.metaKey) parts.push('ctrl')
    if (e.ctrlKey) parts.push('raw_ctrl')
  } else {
    if (e.ctrlKey) parts.push('ctrl')
  }
  if (e.altKey) parts.push('alt')
  if (e.shiftKey) parts.push('shift')

  let key = rawKey
  if ((e.altKey || e.shiftKey) && e.code) {
    const fromCode = keyFromCode(e.code)
    if (fromCode) key = fromCode
  }
  if (MODIFIER_KEYS.has(key)) return ''

  parts.push(key)
  return parts.join('_')
}

export function matchesNuxtShortcut(e: KeyboardEvent, shortcut: string): boolean {
  if (!shortcut || shortcut.includes(' ')) return false
  const parsed = parseShortcutSegment(shortcut)
  if (!parsed) return false
  const { mods, key } = parsed

  if (isMac()) {
    if (e.metaKey !== mods.has('ctrl')) return false
    if (e.ctrlKey !== mods.has('raw_ctrl')) return false
  } else {
    const wantsCtrl = mods.has('ctrl') || mods.has('raw_ctrl')
    if (e.ctrlKey !== wantsCtrl) return false
    if (e.metaKey) return false
  }
  if (e.shiftKey !== mods.has('shift')) return false
  if (e.altKey !== mods.has('alt')) return false

  if (normalizeEventKey(e) === key) return true
  // Shift changes punctuation characters (e.g. Shift+. → >, Shift+[ → {) and on
  // macOS the Option key rewrites most keys (Option+= → ≠, Option+1 → ¡,
  // Option+E → Dead), so fall back to the physical key via e.code.
  if ((mods.has('shift') || mods.has('alt')) && e.code) return keyFromCode(e.code) === key
  return false
}
