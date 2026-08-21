// =============================================================================
// Godot grammars — GDScript, Godot shaders, and the resource/scene formats
// =============================================================================
// Every Godot-specific line of the *renderer* lives here. `languages.ts` holds
// only table rows (extension → id, id → loader); removing Godot support means
// deleting this file and those rows, plus the one catalog entry in
// `main/services/lsp/catalog.ts`.
//
// All three loaders are called from lazy `import()`s, so a user who never opens
// a `.gd` file never pays for any of it — including the legacy modes below,
// which are only reached through this module.
//
// **Why a hand-written `StreamLanguage` and not a Lezer grammar.** There is no
// maintained Lezer parser for GDScript, and writing one is its own project. A
// stream tokenizer gets keywords, annotations, node paths, strings, comments
// and numbers coloured correctly, which is the whole ask; what it gives up is
// structural selection and folding by syntax node. The language *intelligence*
// — completion, hover, diagnostics, go-to-definition — comes from Godot's own
// language server, not from this file, so the parser does not have to be smart.
// =============================================================================

import { StreamLanguage, type StreamParser } from '@codemirror/language'
import type { Extension } from '@codemirror/state'

// ---------------------------------------------------------------------------
// Word lists
// ---------------------------------------------------------------------------
// Deliberately small. The engine API is thousands of classes and there is no
// value in enumerating them: Godot's own naming conventions are consistent
// enough that `Node2D` and `MAX_HEALTH` can be told apart by shape (see
// `identifierStyle`), so only words whose *category* cannot be inferred from
// their spelling are listed.

/** Words that open a block or steer control flow. */
const CONTROL_KEYWORDS = new Set([
  'if',
  'elif',
  'else',
  'for',
  'while',
  'match',
  'when',
  'break',
  'continue',
  'pass',
  'return',
  'await',
  'breakpoint',
  'assert'
])

/** Words that introduce a declaration; most are followed by a name. */
const DEFINITION_KEYWORDS = new Set([
  'func',
  'var',
  'const',
  'class',
  'class_name',
  'extends',
  'enum',
  'signal',
  'static',
  'abstract'
])

/** Word-shaped operators — GDScript spells several of its operators in prose. */
const OPERATOR_KEYWORDS = new Set(['and', 'or', 'not', 'in', 'is', 'as'])

/** Literal constants, styled as constants rather than identifiers. */
const CONSTANTS = new Set(['PI', 'TAU', 'INF', 'NAN'])

/**
 * The `@GlobalScope` / `@GDScript` utility functions, which are in scope
 * everywhere and are not methods of anything. Lower-case, so the shape
 * heuristic would otherwise render them as ordinary variables.
 */
const BUILTIN_FUNCTIONS = new Set([
  'abs',
  'absf',
  'absi',
  'atan',
  'atan2',
  'ceil',
  'ceilf',
  'ceili',
  'clamp',
  'clampf',
  'clampi',
  'cos',
  'deg_to_rad',
  'ease',
  'floor',
  'floorf',
  'floori',
  'fmod',
  'inverse_lerp',
  'is_equal_approx',
  'is_inf',
  'is_instance_valid',
  'is_nan',
  'is_zero_approx',
  'len',
  'lerp',
  'lerp_angle',
  'lerpf',
  'load',
  'log',
  'max',
  'maxf',
  'maxi',
  'min',
  'minf',
  'mini',
  'move_toward',
  'nearest_po2',
  'posmod',
  'pow',
  'preload',
  'print',
  'print_rich',
  'printerr',
  'printt',
  'push_error',
  'push_warning',
  'rad_to_deg',
  'randf',
  'randf_range',
  'randi',
  'randi_range',
  'randomize',
  'range',
  'remap',
  'round',
  'roundf',
  'roundi',
  'sign',
  'signf',
  'signi',
  'sin',
  'smoothstep',
  'snapped',
  'sqrt',
  'str',
  'tan',
  'type_convert',
  'typeof',
  'weakref',
  'wrap',
  'wrapf',
  'wrapi'
])

/**
 * Lower-case built-in types. Their PascalCase siblings (`Vector2`, `Node2D`,
 * `PackedStringArray`, every engine class) are caught by shape instead.
 */
const PRIMITIVE_TYPES = new Set(['bool', 'int', 'float', 'void', 'Variant'])

/** Literals whose own token style says what they are. */
const BOOLEANS = new Set(['true', 'false'])

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

/** What a name means depends on the keyword that introduced it. */
type PendingName = 'value' | 'type' | null

interface GdState {
  /** Set while inside a multi-line construct; null means the base tokenizer. */
  tokenize: Tokenizer | null
  /** Quote that closes the multi-line string currently being scanned. */
  stringDelimiter: string
  /** Indentation of the line the last code token was seen on. */
  blockIndent: number
  /** Indentation of the line currently being scanned. */
  lineIndent: number
  /** The last code token on a line was `:`, so the next line opens a block. */
  opensBlock: boolean
  /** The previous token was `.`, so the next name is a member, not a variable. */
  afterDot: boolean
  /** A declaration keyword is waiting for the name it declares. */
  pendingName: PendingName
}

type Tokenizer = (stream: StringStreamLike, state: GdState) => string | null

/**
 * The subset of CodeMirror's `StringStream` this mode uses. Typed structurally
 * because `@codemirror/language` does not export the class itself.
 */
interface StringStreamLike {
  sol(): boolean
  eol(): boolean
  peek(): string | undefined
  next(): string | undefined
  eat(match: string | RegExp | ((ch: string) => boolean)): string | undefined
  eatWhile(match: string | RegExp | ((ch: string) => boolean)): boolean
  eatSpace(): boolean
  skipToEnd(): void
  match(pattern: string | RegExp, consume?: boolean): boolean | RegExpMatchArray | null
  indentation(): number
  current(): string
}

const IDENTIFIER_START = /[A-Za-z_]/
const IDENTIFIER_CHAR = /[A-Za-z0-9_]/
const OPERATOR_CHAR = /[+\-*/%<>=!&|^~:]/

// ---------------------------------------------------------------------------
// Tokenizers
// ---------------------------------------------------------------------------

/**
 * A `"""`/`'''` block, which survives across lines. Godot 4.3 also treats a
 * triple-quoted string in statement position as a doc comment, but it is a
 * string to the parser and is styled as one here.
 */
function multilineString(stream: StringStreamLike, state: GdState): string {
  const delimiter = state.stringDelimiter
  while (!stream.eol()) {
    if (stream.eat('\\')) {
      stream.next()
      continue
    }
    if (stream.match(delimiter)) {
      state.tokenize = null
      return 'string.special'
    }
    stream.next()
  }
  return 'string.special'
}

/** A single-line `"…"` / `'…'`, closed by its delimiter or by the line ending. */
function singleLineString(quote: string): Tokenizer {
  return (stream, state) => {
    while (!stream.eol()) {
      if (stream.eat('\\')) {
        stream.next()
        continue
      }
      if (stream.eat(quote)) {
        state.tokenize = null
        return 'string'
      }
      stream.next()
    }
    // An unterminated string ends at the newline rather than swallowing the
    // rest of the file — the common case is a quote the user is still typing.
    state.tokenize = null
    return 'string'
  }
}

/**
 * Classify a bare identifier by shape, which is what makes the word lists above
 * able to stay short: Godot's conventions are `PascalCase` for classes,
 * `SCREAMING_SNAKE_CASE` for constants, `snake_case` for everything else.
 */
function identifierStyle(word: string): string {
  if (PRIMITIVE_TYPES.has(word)) return 'typeName'
  if (CONSTANTS.has(word)) return 'variableName.standard'
  if (BUILTIN_FUNCTIONS.has(word)) return 'variableName.standard'
  // `MAX_HEALTH` — all caps with no lower-case letter, and more than one
  // character so a loop's `I` is not mistaken for a constant's shape.
  if (word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word)) {
    return 'variableName.standard'
  }
  if (/^[A-Z]/.test(word)) return 'typeName'
  return 'variableName'
}

function tokenBase(stream: StringStreamLike, state: GdState): string | null {
  if (stream.eatSpace()) return null

  const ch = stream.peek()
  if (ch === undefined) return null

  // ── Comments ────────────────────────────────────────────────────────────
  // `##` is Godot's documentation comment. Both stop at the line end, and both
  // are excluded from the block-structure bookkeeping below, so a comment line
  // never moves the indentation baseline.
  if (ch === '#') {
    stream.skipToEnd()
    return 'comment'
  }

  // ── Annotations ─────────────────────────────────────────────────────────
  // `@export`, `@onready`, `@tool`, and the whole `@export_*` family — matched
  // by shape so new ones need no change here.
  if (ch === '@') {
    stream.next()
    stream.eatWhile(IDENTIFIER_CHAR)
    noteCode(state, false)
    return 'attributeName'
  }

  // ── Node paths ──────────────────────────────────────────────────────────
  // `$Node/Child`, `$"quoted name"`, and `%UniqueName`. The path body is part
  // of the token: it names a node, not a chain of member accesses, so letting
  // `/` and `.` through here keeps it from being retokenized as division.
  //
  // The sigil only binds when a name actually follows it — `%` is also the
  // modulo operator, and `a % 2` must not become a node path. `a %b` is
  // genuinely ambiguous (it *is* a unique-name node to Godot's own parser), and
  // resolving it the same way is the right call.
  if (ch === '$' || ch === '%') {
    const next = peekAhead(stream)
    if (IDENTIFIER_START.test(next) || next === '/' || next === '"' || next === "'") {
      stream.next()
      if (stream.peek() === '"' || stream.peek() === "'") {
        const quote = stream.next() as string
        while (!stream.eol() && !stream.eat(quote)) stream.next()
      } else {
        stream.eatWhile(/[A-Za-z0-9_/.%]/)
      }
      noteCode(state, false)
      return 'variableName.special'
    }
    // Otherwise fall through: `%` is modulo, and a bare `$` is a typo.
  }

  // ── Strings ─────────────────────────────────────────────────────────────
  // `&"…"` is a StringName and `^"…"` a NodePath; `r"…"` is a raw string. The
  // prefix is part of the literal.
  if ((ch === '&' || ch === '^' || ch === 'r') && /["']/.test(peekAhead(stream))) {
    stream.next()
    return openString(stream, state)
  }
  if (ch === '"' || ch === "'") return openString(stream, state)

  // ── Numbers ─────────────────────────────────────────────────────────────
  // Underscore separators are legal anywhere in the digits (`1_000_000`).
  if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(peekAhead(stream)))) {
    if (stream.match(/^0[xX][0-9a-fA-F_]+/) || stream.match(/^0[bB][01_]+/)) {
      noteCode(state, false)
      return 'number'
    }
    stream.match(/^[0-9_]*\.?[0-9_]*([eE][+-]?[0-9_]+)?/)
    noteCode(state, false)
    return 'number'
  }

  // ── Words ───────────────────────────────────────────────────────────────
  if (IDENTIFIER_START.test(ch)) {
    stream.eatWhile(IDENTIFIER_CHAR)
    const word = stream.current()
    const afterDot = state.afterDot
    const pending = state.pendingName
    noteCode(state, false)

    // A member access is a property whatever the name looks like: `node.name`
    // must not be styled as a built-in just because `name` is a common word.
    if (afterDot) return 'propertyName'

    if (word === 'self' || word === 'super') return 'self'
    if (BOOLEANS.has(word)) return 'bool'
    if (word === 'null') return 'null'
    if (CONTROL_KEYWORDS.has(word)) return 'controlKeyword'
    if (OPERATOR_KEYWORDS.has(word)) return 'operatorKeyword'

    if (DEFINITION_KEYWORDS.has(word)) {
      // `extends Node2D` and `class_name Player` name a type; `func`, `var`,
      // `const` and `signal` name a value. `static` modifies whatever follows,
      // so it leaves any pending expectation untouched.
      if (word === 'extends' || word === 'class_name' || word === 'class' || word === 'enum') {
        state.pendingName = 'type'
      } else if (word !== 'static' && word !== 'abstract') {
        state.pendingName = 'value'
      } else {
        state.pendingName = pending
      }
      return 'definitionKeyword'
    }

    if (pending === 'type') return 'typeName.definition'
    if (pending === 'value') return 'variableName.definition'

    return identifierStyle(word)
  }

  // ── Punctuation and operators ───────────────────────────────────────────
  if (ch === '.') {
    stream.next()
    noteCode(state, false)
    state.afterDot = true
    return 'punctuation'
  }

  if (/[[\]{}()]/.test(ch)) {
    stream.next()
    noteCode(state, false)
    return 'bracket'
  }

  if (ch === ',' || ch === ';') {
    stream.next()
    noteCode(state, false)
    return 'punctuation'
  }

  if (OPERATOR_CHAR.test(ch)) {
    stream.eatWhile(OPERATOR_CHAR)
    const op = stream.current()
    // A trailing `:` is what opens a block — `func f():`, `if x:`, `match y:`
    // — and also what ends a match arm. `:=` and `->` are operators, not block
    // openers, which is why the whole run is inspected rather than the char.
    noteCode(state, op === ':')
    return 'operator'
  }

  stream.next()
  noteCode(state, false)
  return null
}

/** Enter a string, choosing the single- or multi-line tokenizer. */
function openString(stream: StringStreamLike, state: GdState): string {
  const quote = stream.next() as string
  noteCode(state, false)

  const triple = quote + quote
  if (stream.match(triple)) {
    state.stringDelimiter = quote + quote + quote
    state.tokenize = multilineString
    return multilineString(stream, state)
  }

  state.tokenize = singleLineString(quote)
  return state.tokenize(stream, state) as string
}

/** The character after the one at the head of the stream, or `''` at the end. */
function peekAhead(stream: StringStreamLike): string {
  const rest = stream.match(/^.(.)/, false)
  return Array.isArray(rest) ? (rest[1] ?? '') : ''
}

/**
 * Record that a code token was seen on the current line.
 *
 * This is the whole of the block-structure bookkeeping. Committing on *every*
 * token — rather than trying to detect the end of a line — means that at the
 * start of any line, `blockIndent`/`opensBlock` already describe the last code
 * token of the previous line, which is exactly what `indent` needs. Comments
 * deliberately do not call this, so a commented-out line never shifts the
 * baseline.
 */
function noteCode(state: GdState, opensBlock: boolean): void {
  state.blockIndent = state.lineIndent
  state.opensBlock = opensBlock
  state.afterDot = false
  // A declaration keyword's expectation is satisfied by the very next token,
  // whatever it turns out to be. Callers that *set* an expectation read the old
  // value before calling this and assign the new one after, so clearing here
  // stops `var a = MAX_HEALTH` from styling `MAX_HEALTH` as the declared name.
  state.pendingName = null
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

export const gdscriptParser: StreamParser<GdState> = {
  name: 'gdscript',

  startState: () => ({
    tokenize: null,
    stringDelimiter: '"""',
    blockIndent: 0,
    lineIndent: 0,
    opensBlock: false,
    afterDot: false,
    pendingName: null
  }),

  token(stream, state) {
    const s = stream as unknown as StringStreamLike
    if (s.sol()) {
      state.lineIndent = s.indentation()
      // A declaration's name must appear on the line that declared it.
      if (!state.tokenize) state.pendingName = null
    }
    const tokenize = state.tokenize
    return tokenize ? tokenize(s, state) : tokenBase(s, state)
  },

  /**
   * GDScript is indentation-structured like Python, so the rule is the same:
   * a line after one ending in `:` is indented one unit further, `elif`/`else`
   * come back out one, and everything else lines up with the block it is in.
   *
   * Inside a multi-line string there is no meaningful answer — returning null
   * leaves the user's own indentation alone rather than reflowing their text.
   */
  indent(state, textAfter, context) {
    if (state.tokenize) return null

    const base = state.blockIndent
    if (state.opensBlock) return base + context.unit
    if (/^\s*(elif\b|else\b)/.test(textAfter)) return Math.max(0, base - context.unit)
    return base
  },

  languageData: {
    commentTokens: { line: '#' },
    // Re-indent the moment the branch keyword is complete, so `else:` snaps out
    // to its `if` without the user reaching for backspace.
    indentOnInput: /^\s*(elif |else:?)$/,
    closeBrackets: { brackets: ['(', '[', '{', "'", '"'] }
  }
}

// ---------------------------------------------------------------------------
// Loaders
// ---------------------------------------------------------------------------

/** `.gd` — the hand-written tokenizer above. */
export function gdscript(): Extension {
  return StreamLanguage.define(gdscriptParser)
}

/**
 * `.gdshader` / `.gdshaderinc`. Godot's shading language is GLSL with engine
 * built-ins bolted on, and the legacy `clike` package already ships a GLSL
 * (`shader`) mode — close enough that hand-writing one would be strictly worse.
 *
 * Note that Godot's language server does *not* serve these files (verified
 * against 4.7: no diagnostics, no symbols, no completions), so highlighting is
 * all they get. That is why `gdshader` is absent from the catalog entry's
 * `languageIds`.
 */
export async function gdshader(): Promise<Extension> {
  const { shader } = await import('@codemirror/legacy-modes/mode/clike')
  return StreamLanguage.define(shader)
}

/**
 * `.tscn`, `.tres`, `.godot`, `.import` — Godot's INI-with-sections resource
 * format. The `properties` mode gets sections, keys and values right, which is
 * enough to read and hand-edit one; these are generated files, not a language
 * anyone writes at length.
 */
export async function gdresource(): Promise<Extension> {
  const { properties } = await import('@codemirror/legacy-modes/mode/properties')
  return StreamLanguage.define(properties)
}
