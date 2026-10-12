// ---------------------------------------------------------------------------
// previewKeys — key names → CDP key events for the preview input tools (WS18-13).
// ---------------------------------------------------------------------------
//
// `Input.dispatchKeyEvent` needs `key`, `code` and a Windows virtual key code
// for the browser to treat a key as real: without the key code, Tab doesn't
// move focus and Enter doesn't submit. This is the table `kleron_preview_press`
// and `kleron_preview_type` resolve through.
//
// Electron-free so the table and the parsing are unit tested (previewKeys.test.ts).

export type KeyModifier = 'Alt' | 'Control' | 'Meta' | 'Shift'

export const KEY_MODIFIERS: readonly KeyModifier[] = ['Alt', 'Control', 'Meta', 'Shift']

/** CDP `modifiers` bitmask. */
const MODIFIER_BITS: Record<KeyModifier, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }

const MODIFIER_ALIASES: Record<string, KeyModifier> = {
  alt: 'Alt',
  option: 'Alt',
  control: 'Control',
  ctrl: 'Control',
  meta: 'Meta',
  cmd: 'Meta',
  command: 'Meta',
  super: 'Meta',
  shift: 'Shift'
}

export interface KeyDefinition {
  key: string
  code: string
  keyCode: number
  /** The character the key commits, when it commits one. */
  text?: string
}

const NAMED_KEYS: Record<string, KeyDefinition> = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  Insert: { key: 'Insert', code: 'Insert', keyCode: 45 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 }
}
for (let n = 1; n <= 12; n++) {
  NAMED_KEYS[`F${n}`] = { key: `F${n}`, code: `F${n}`, keyCode: 111 + n }
}

const KEY_ALIASES: Record<string, string> = {
  esc: 'Escape',
  return: 'Enter',
  del: 'Delete',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  ' ': 'Space',
  spacebar: 'Space'
}

/** Unshifted punctuation: [code, keyCode]. */
const PUNCTUATION: Record<string, [string, number]> = {
  ';': ['Semicolon', 186],
  '=': ['Equal', 187],
  ',': ['Comma', 188],
  '-': ['Minus', 189],
  '.': ['Period', 190],
  '/': ['Slash', 191],
  '`': ['Backquote', 192],
  '[': ['BracketLeft', 219],
  '\\': ['Backslash', 220],
  ']': ['BracketRight', 221],
  "'": ['Quote', 222]
}

const NAMED_BY_LOWER = new Map(Object.keys(NAMED_KEYS).map((k) => [k.toLowerCase(), k]))

/** Resolve a key name ("Tab", "esc", "a", "F5") to its definition, or null. */
export function resolveKey(name: string, shift = false): KeyDefinition | null {
  const alias = KEY_ALIASES[name.toLowerCase()] ?? KEY_ALIASES[name]
  const named = NAMED_KEYS[alias ?? NAMED_BY_LOWER.get(name.toLowerCase()) ?? name]
  if (named) return named
  if ([...name].length !== 1) return null

  if (/^[a-z]$/i.test(name)) {
    const upper = name.toUpperCase()
    const ch = shift ? upper : name
    return { key: ch, code: `Key${upper}`, keyCode: upper.charCodeAt(0), text: ch }
  }
  if (/^[0-9]$/.test(name)) {
    return { key: name, code: `Digit${name}`, keyCode: name.charCodeAt(0), text: name }
  }
  const punct = PUNCTUATION[name]
  if (punct) return { key: name, code: punct[0], keyCode: punct[1], text: name }
  // Any other printable character (shifted symbols, non-ASCII): commit it as text.
  return { key: name, code: '', keyCode: 0, text: name }
}

export interface ParsedKeyPress {
  definition: KeyDefinition
  modifiers: KeyModifier[]
  /** CDP `modifiers` bitmask. */
  mask: number
  /** Normalized label, e.g. "Shift+Tab". */
  label: string
}

/**
 * Parse a press: `key` may be a plain name ("Tab") or a chord ("Control+a",
 * "Shift+Tab"), combined with any explicit `modifiers`. Throws an actionable
 * error for an unknown key or modifier.
 */
export function parseKeyPress(key: string, modifiers: readonly string[] = []): ParsedKeyPress {
  // "+" alone (or a trailing "++") is the plus key, not a separator.
  const parts = key.length > 1 ? key.split(/\+(?!$)/) : [key]
  const keyName = parts.pop() ?? ''
  const mods = new Set<KeyModifier>()
  for (const raw of [...parts, ...modifiers]) {
    const mod = MODIFIER_ALIASES[raw.trim().toLowerCase()]
    if (!mod) {
      throw new Error(
        `Unknown modifier ${JSON.stringify(raw)}. Use one of ${KEY_MODIFIERS.join(', ')}.`
      )
    }
    mods.add(mod)
  }
  const definition = resolveKey(keyName, mods.has('Shift'))
  if (!definition) {
    throw new Error(
      `Unknown key ${JSON.stringify(keyName)}. Use a single character or one of ` +
        `${Object.keys(NAMED_KEYS).join(', ')}.`
    )
  }
  const ordered = KEY_MODIFIERS.filter((m) => mods.has(m))
  const mask = ordered.reduce((acc, m) => acc | MODIFIER_BITS[m], 0)
  const keyLabel = definition.key === ' ' ? 'Space' : definition.key
  return {
    definition,
    modifiers: ordered,
    mask,
    label: [...ordered, keyLabel].join('+')
  }
}

/**
 * Whether a press commits its character. A Control/Meta/Alt chord is a
 * shortcut, not text, so it must not insert anything.
 */
export function pressCommitsText(press: ParsedKeyPress): boolean {
  if (!press.definition.text) return false
  return !press.modifiers.some((m) => m === 'Control' || m === 'Meta' || m === 'Alt')
}

export type TypedSegment = { kind: 'text'; text: string } | { kind: 'key'; key: 'Enter' | 'Tab' }

/**
 * Split text to type into insertText runs and the special keys inside it:
 * a newline is an Enter press and a tab a Tab press, so a textarea gets its
 * line breaks and Tab moves focus like a real keyboard.
 */
export function splitTypedText(text: string): TypedSegment[] {
  const out: TypedSegment[] = []
  let run = ''
  const flush = (): void => {
    if (run) out.push({ kind: 'text', text: run })
    run = ''
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\r' && text[i + 1] === '\n') continue // CRLF → one Enter
    if (ch === '\n' || ch === '\r') {
      flush()
      out.push({ kind: 'key', key: 'Enter' })
    } else if (ch === '\t') {
      flush()
      out.push({ kind: 'key', key: 'Tab' })
    } else {
      run += ch
    }
  }
  flush()
  return out
}
