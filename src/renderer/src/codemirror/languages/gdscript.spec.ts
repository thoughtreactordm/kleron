import { StringStream, type IndentContext } from '@codemirror/language'
import { describe, expect, it } from 'vitest'
import { gdresource, gdscript, gdscriptParser, gdshader } from './gdscript'

const INDENT_UNIT = 4
const TAB_SIZE = 4

interface Token {
  text: string
  style: string | null
}

/**
 * Run the parser over a document exactly the way `StreamLanguage` does — one
 * `StringStream` per line, state threaded across them, blank lines routed to
 * `blankLine`. Testing the parser rather than a rendered editor keeps this a
 * unit test with no DOM.
 */
function tokenize(doc: string): Token[] {
  const parser = gdscriptParser
  const state = parser.startState!(INDENT_UNIT)
  const tokens: Token[] = []

  for (const line of doc.split('\n')) {
    const stream = new StringStream(line, TAB_SIZE, INDENT_UNIT)
    if (stream.eol()) {
      parser.blankLine?.(state, INDENT_UNIT)
      continue
    }
    while (!stream.eol()) {
      stream.start = stream.pos
      const style = parser.token(stream, state)
      // The same guard `readToken` enforces; a mode that fails it hangs the
      // editor, so a test that hangs here has found a real bug.
      expect(stream.pos).toBeGreaterThan(stream.start)
      const text = stream.current()
      if (text.trim()) tokens.push({ text, style })
    }
  }
  return tokens
}

/** The style the tokenizer gave `text`, or undefined if it never emitted it. */
function styleOf(doc: string, text: string): string | null | undefined {
  return tokenize(doc).find((t) => t.text === text)?.style
}

/** Indentation the mode suggests for a line appended after `doc`. */
function indentAfter(doc: string, textAfter = ''): number | null | undefined {
  const parser = gdscriptParser
  const state = parser.startState!(INDENT_UNIT)
  for (const line of doc.split('\n')) {
    const stream = new StringStream(line, TAB_SIZE, INDENT_UNIT)
    if (stream.eol()) {
      parser.blankLine?.(state, INDENT_UNIT)
      continue
    }
    while (!stream.eol()) {
      stream.start = stream.pos
      parser.token(stream, state)
    }
  }
  return parser.indent?.(state, textAfter, { unit: INDENT_UNIT } as IndentContext)
}

describe('gdscript tokenizer', () => {
  it('styles the declaration keywords', () => {
    const doc = 'extends Node2D\nclass_name Player\nsignal hit\nconst MAX := 3\nstatic var count'
    for (const word of ['extends', 'class_name', 'signal', 'const', 'static', 'var']) {
      expect(styleOf(doc, word), word).toBe('definitionKeyword')
    }
  })

  it('styles control flow and word-shaped operators apart from declarations', () => {
    const doc = 'func f():\n\tif x and y:\n\t\tawait g()\n\tmatch v:\n\t\t_: return 1'
    expect(styleOf(doc, 'if')).toBe('controlKeyword')
    expect(styleOf(doc, 'await')).toBe('controlKeyword')
    expect(styleOf(doc, 'match')).toBe('controlKeyword')
    expect(styleOf(doc, 'return')).toBe('controlKeyword')
    expect(styleOf(doc, 'and')).toBe('operatorKeyword')
    expect(styleOf(doc, 'func')).toBe('definitionKeyword')
  })

  it('names what a declaration keyword declares', () => {
    expect(styleOf('func take_damage(a):', 'take_damage')).toBe('variableName.definition')
    expect(styleOf('var speed = 1', 'speed')).toBe('variableName.definition')
    expect(styleOf('signal hit', 'hit')).toBe('variableName.definition')
    // `extends`/`class_name` name a type, not a value.
    expect(styleOf('extends CharacterBody2D', 'CharacterBody2D')).toBe('typeName.definition')
    expect(styleOf('class_name Player', 'Player')).toBe('typeName.definition')
  })

  it('does not carry a pending declaration onto the next line', () => {
    // `var` with no name is mid-typing; the next line must not be swallowed.
    expect(styleOf('var\nprint("hi")', 'print')).toBe('variableName.standard')
  })

  it('styles annotations, including ones it has never heard of', () => {
    const doc = '@tool\n@export var a\n@onready var b := 1\n@export_range(0, 10) var c'
    expect(styleOf(doc, '@tool')).toBe('attributeName')
    expect(styleOf(doc, '@export')).toBe('attributeName')
    expect(styleOf(doc, '@onready')).toBe('attributeName')
    // Matched by shape, so the whole `@export_*` family works with no word list.
    expect(styleOf(doc, '@export_range')).toBe('attributeName')
  })

  it('reads a node path as one token, sigil and all', () => {
    expect(styleOf('var a = $Sprite2D', '$Sprite2D')).toBe('variableName.special')
    expect(styleOf('var a = $Node/Path/Deep', '$Node/Path/Deep')).toBe('variableName.special')
    expect(styleOf('var a = %UniqueName', '%UniqueName')).toBe('variableName.special')
    expect(styleOf('var a = $"quoted node"', '$"quoted node"')).toBe('variableName.special')
  })

  it('still reads % as an operator when it is not a unique-name path', () => {
    // `%` binds as a node path only when a name follows it.
    expect(styleOf('var a = 7 % 2', '%')).toBe('operator')
  })

  it('handles strings, including triple-quoted blocks spanning lines', () => {
    expect(styleOf('var s = "hello"', '"hello"')).toBe('string')
    expect(styleOf("var s = 'hello'", "'hello'")).toBe('string')
    expect(styleOf('var s = "a \\" b"', '"a \\" b"')).toBe('string')
    // StringName and NodePath literals keep their prefix.
    expect(styleOf('var s = &"name"', '&"name"')).toBe('string')
    expect(styleOf('var s = ^"path"', '^"path"')).toBe('string')

    const block = 'var s = """\nline one\nline two\n"""\nvar after = 1'
    const tokens = tokenize(block)
    expect(tokens.find((t) => t.text === 'line one')?.style).toBe('string.special')
    expect(tokens.find((t) => t.text === 'line two')?.style).toBe('string.special')
    // Crucially, the mode leaves the string again.
    expect(tokens.find((t) => t.text === 'after')?.style).toBe('variableName.definition')
  })

  it('does not let an unterminated string swallow the rest of the file', () => {
    const tokens = tokenize('var s = "oops\nfunc after():')
    expect(tokens.find((t) => t.text === 'func')?.style).toBe('definitionKeyword')
  })

  it('handles comments without letting them steer anything else', () => {
    expect(styleOf('# just a note', '# just a note')).toBe('comment')
    expect(styleOf('## a doc comment', '## a doc comment')).toBe('comment')
    expect(styleOf('var a = 1 # trailing', '# trailing')).toBe('comment')
  })

  it('reads numbers in every spelling GDScript allows', () => {
    for (const [doc, text] of [
      ['var a = 42', '42'],
      ['var a = 3.14', '3.14'],
      ['var a = 1_000_000', '1_000_000'],
      ['var a = 0xFF', '0xFF'],
      ['var a = 0b1010', '0b1010'],
      ['var a = 1e-3', '1e-3']
    ]) {
      expect(styleOf(doc, text), text).toBe('number')
    }
  })

  it('tells constants, classes and plain names apart by shape', () => {
    const doc = 'var a = MAX_HEALTH\nvar b = Vector2(1, 2)\nvar c = some_value\nvar d = PI'
    expect(styleOf(doc, 'MAX_HEALTH')).toBe('variableName.standard')
    expect(styleOf(doc, 'Vector2')).toBe('typeName')
    expect(styleOf(doc, 'some_value')).toBe('variableName')
    expect(styleOf(doc, 'PI')).toBe('variableName.standard')
    expect(styleOf('print("x")', 'print')).toBe('variableName.standard')
  })

  it('treats anything after a dot as a member, whatever it is spelled like', () => {
    // `print` is a built-in, but `node.print` is a method call on `node`.
    expect(styleOf('node.print()', 'print')).toBe('propertyName')
    expect(styleOf('self.position', 'position')).toBe('propertyName')
    expect(styleOf('self.position', 'self')).toBe('self')
  })

  it('styles literals as literals', () => {
    expect(styleOf('var a = true', 'true')).toBe('bool')
    expect(styleOf('var a = false', 'false')).toBe('bool')
    expect(styleOf('var a = null', 'null')).toBe('null')
  })
})

describe('gdscript indentation', () => {
  it('opens a block after a line ending in a colon', () => {
    expect(indentAfter('func _ready():')).toBe(INDENT_UNIT)
    expect(indentAfter('func _ready():\n    if x:')).toBe(INDENT_UNIT * 2)
  })

  it('does not open a block for a colon that is not a block opener', () => {
    // `:=` is inferred assignment and `->` a return type; neither indents.
    expect(indentAfter('var speed := 300.0')).toBe(0)
    expect(indentAfter('func f() -> int:\n    var x := 1')).toBe(INDENT_UNIT)
  })

  it('holds the block indent across following lines', () => {
    expect(indentAfter('func f():\n    var a = 1\n    var b = 2')).toBe(INDENT_UNIT)
  })

  it('pulls else and elif back out one unit', () => {
    const doc = 'func f():\n    if x:\n        pass'
    expect(indentAfter(doc, 'else:')).toBe(INDENT_UNIT)
    expect(indentAfter(doc, 'elif y:')).toBe(INDENT_UNIT)
  })

  it('ignores comment-only lines when deciding the baseline', () => {
    expect(indentAfter('func f():\n    var a = 1\n# note')).toBe(INDENT_UNIT)
  })

  it('leaves indentation alone inside a multi-line string', () => {
    expect(indentAfter('var s = """\n  ragged text')).toBeNull()
  })
})

describe('godot language loaders', () => {
  it('builds the GDScript extension', () => {
    expect(gdscript()).toBeTruthy()
  })

  it('lazily loads the shader and resource grammars', async () => {
    await expect(gdshader()).resolves.toBeTruthy()
    await expect(gdresource()).resolves.toBeTruthy()
  })
})
