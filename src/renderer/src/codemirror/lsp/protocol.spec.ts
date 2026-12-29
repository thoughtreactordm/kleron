import { EditorState, Text, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import type { LspDiagnostic, LspSymbolInformation } from '@shared/lsp'
import {
  completionDetail,
  completionInsertText,
  completionLabel,
  completionRange,
  completionType,
  diagnosticSeverity,
  flattenMarkup,
  flattenSymbols,
  isSnippet,
  lspSnippetToCm,
  offsetToPosition,
  pathToUri,
  positionToOffset,
  rangeToOffsets,
  rankBoost,
  symbolKindIcon,
  symbolKindName,
  toCmDiagnostics,
  toCompletion,
  uriToPath
} from './protocol'

const doc = Text.of(['fn main() {', '    println!("hi");', '}'])

describe('positions', () => {
  it('converts an LSP position to an offset and back', () => {
    const position = { line: 1, character: 4 }
    const offset = positionToOffset(doc, position)

    expect(doc.sliceString(offset, offset + 7)).toBe('println')
    expect(offsetToPosition(doc, offset)).toEqual(position)
  })

  it('clamps a position past the end of a shortened document', () => {
    // Servers answer against the version they last saw, which may be longer
    // than what is on screen.
    expect(positionToOffset(doc, { line: 99, character: 0 })).toBe(doc.line(3).from)
    expect(positionToOffset(doc, { line: 1, character: 999 })).toBe(doc.line(2).to)
    expect(positionToOffset(doc, { line: -4, character: -4 })).toBe(0)
  })

  it('clamps an offset past the end of the document', () => {
    expect(offsetToPosition(doc, doc.length + 50)).toEqual({ line: 2, character: 1 })
    expect(offsetToPosition(doc, -10)).toEqual({ line: 0, character: 0 })
  })

  it('orders a reversed range', () => {
    const range = { start: { line: 1, character: 8 }, end: { line: 1, character: 4 } }
    const { from, to } = rangeToOffsets(doc, range)

    expect(from).toBeLessThan(to)
    expect(doc.sliceString(from, to)).toBe('prin')
  })
})

describe('uris', () => {
  it('round-trips a posix path', () => {
    expect(pathToUri('/home/dev/src/main.rs')).toBe('file:///home/dev/src/main.rs')
    expect(uriToPath('file:///home/dev/src/main.rs')).toBe('/home/dev/src/main.rs')
  })

  it('escapes characters that would be read as URI syntax', () => {
    const uri = pathToUri('/home/dev/my project/a#b?c.ts')

    expect(uri).toBe('file:///home/dev/my%20project/a%23b%3Fc.ts')
    expect(uriToPath(uri)).toBe('/home/dev/my project/a#b?c.ts')
  })

  it('keeps a Windows drive letter readable, as Node does', () => {
    expect(pathToUri('C:\\src\\main.rs')).toBe('file:///C:/src/main.rs')
    expect(uriToPath('file:///C:/src/main.rs')).toBe('C:/src/main.rs')
  })

  it('accepts the shapes servers actually emit', () => {
    // rust-analyzer has historically sent both of these.
    expect(uriToPath('file:/home/dev/a.rs')).toBe('/home/dev/a.rs')
    expect(uriToPath('file://localhost/home/dev/a.rs')).toBe('/home/dev/a.rs')
  })

  it('leaves a non-file URI alone', () => {
    expect(uriToPath('untitled:Untitled-1')).toBe('untitled:Untitled-1')
  })
})

describe('flattenMarkup', () => {
  it('accepts every shape the protocol allows', () => {
    expect(flattenMarkup('plain')).toBe('plain')
    expect(flattenMarkup({ kind: 'markdown', value: '# hi' })).toBe('# hi')
    expect(flattenMarkup(['a', 'b'])).toBe('a\n\nb')
    expect(flattenMarkup(null)).toBe('')
    expect(flattenMarkup({ unrelated: true })).toBe('')
  })

  it('re-fences a legacy MarkedString code block', () => {
    expect(flattenMarkup({ language: 'rust', value: 'fn main()' })).toBe('```rust\nfn main()\n```')
  })
})

describe('completion mapping', () => {
  it('lands every LSP kind on a type CodeMirror has an icon for', () => {
    const ICONS = new Set([
      'class',
      'constant',
      'enum',
      'function',
      'interface',
      'keyword',
      'method',
      'namespace',
      'property',
      'text',
      'type',
      'variable'
    ])

    for (let kind = 1; kind <= 25; kind++) expect(ICONS).toContain(completionType(kind))
    expect(completionType(undefined)).toBe('text')
    expect(completionType(999)).toBe('text')
  })

  it('reads a rich label and its details', () => {
    expect(completionLabel('push')).toBe('push')
    expect(completionLabel({ label: 'push', detail: '(value: T)' })).toBe('push')
    expect(
      completionDetail({ label: { label: 'push', detail: '(value: T)', description: 'Vec<T>' } })
    ).toBe('(value: T) Vec<T>')
    expect(completionDetail({ label: 'push', detail: 'fn' })).toBe('fn')
  })

  it('prefers textEdit over insertText over the label', () => {
    const range = { start: { line: 0, character: 3 }, end: { line: 0, character: 4 } }
    expect(
      completionInsertText({
        label: 'main',
        insertText: 'main()',
        textEdit: { range, newText: 'X' }
      })
    ).toBe('X')
    expect(completionInsertText({ label: 'main', insertText: 'main()' })).toBe('main()')
    expect(completionInsertText({ label: 'main' })).toBe('main')
  })

  it('takes the replace side of an InsertReplaceEdit', () => {
    const insert = { start: { line: 0, character: 3 }, end: { line: 0, character: 4 } }
    const replace = { start: { line: 0, character: 3 }, end: { line: 0, character: 7 } }

    expect(
      completionRange(doc, { label: 'x', textEdit: { newText: 'x', insert, replace } })
    ).toEqual(rangeToOffsets(doc, replace))
    expect(completionRange(doc, { label: 'x' })).toBeNull()
  })

  it('detects the snippet insert-text format', () => {
    expect(isSnippet({ label: 'x', insertTextFormat: 2 })).toBe(true)
    expect(isSnippet({ label: 'x', insertTextFormat: 1 })).toBe(false)
    expect(isSnippet({ label: 'x' })).toBe(false)
  })

  it('keeps the server ordering visible through boost, then flattens', () => {
    expect(rankBoost(0)).toBe(99)
    expect(rankBoost(1)).toBeLessThan(rankBoost(0))
    expect(rankBoost(98)).toBe(1)
    expect(rankBoost(99)).toBe(0)
    expect(rankBoost(5000)).toBe(0)
  })
})

describe('accepting a completion', () => {
  it('leaves the caret after the inserted text when an import is added above it', () => {
    let state = EditorState.create({ doc: 'use a;\n\nfoo' })
    const view = {
      get state() {
        return state
      },
      dispatch: (spec: TransactionSpec) => (state = state.update(spec).state)
    } as unknown as EditorView
    const start = { line: 1, character: 0 }
    const completion = toCompletion(
      {
        label: 'fooBar',
        insertText: 'foo(\r\n)',
        additionalTextEdits: [{ range: { start, end: start }, newText: 'use b;\n' }]
      },
      0
    )

    if (typeof completion.apply !== 'function') throw new Error('no apply')
    completion.apply(view, completion, 8, 11)

    expect(state.doc.toString()).toBe('use a;\nuse b;\n\nfoo(\n)')
    expect(state.selection.main.head).toBe(state.doc.length)
  })
})

describe('lspSnippetToCm', () => {
  it('rewrites bare tab stops, which CodeMirror does not understand', () => {
    expect(lspSnippetToCm('println!($1)')).toBe('println!(${1})')
    expect(lspSnippetToCm('loop { $0 }')).toBe('loop \\{ ${0} \\}')
  })

  it('keeps numbered placeholders and their defaults', () => {
    expect(lspSnippetToCm('fn ${1:name}(${2:args})')).toBe('fn ${1:name}(${2:args})')
    expect(lspSnippetToCm('${1}')).toBe('${1}')
  })

  it('collapses a choice to its first option', () => {
    expect(lspSnippetToCm('${1|pub,pub(crate),private|}')).toBe('${1:pub}')
  })

  it('drops variables it cannot resolve, keeping their defaults', () => {
    expect(lspSnippetToCm('// $TM_FILENAME')).toBe('// ')
    expect(lspSnippetToCm('// ${TM_FILENAME:untitled}')).toBe('// untitled')
  })

  it('escapes literal braces so CodeMirror does not read them as fields', () => {
    // CodeMirror treats *any* `${…}` as a placeholder, so plain braces in the
    // inserted text have to be escaped — it strips the backslashes on insert.
    expect(lspSnippetToCm('impl Foo { }')).toBe('impl Foo \\{ \\}')
  })

  it('emits an LSP-escaped dollar-brace as inert literal text', () => {
    // `\${x}` is how LSP spells a literal `${x}`. The `$` survives unescaped
    // but the brace does not, so CodeMirror's `[#$]\{` never matches.
    expect(lspSnippetToCm('`\\${x}`')).toBe('`$\\{x\\}`')
  })

  it('honours LSP backslash escapes', () => {
    expect(lspSnippetToCm('cost: \\$5')).toBe('cost: $5')
    expect(lspSnippetToCm('a\\}b')).toBe('a\\}b')
  })

  it('flattens a nested placeholder to its text', () => {
    // The inner tab stop is lost; emitting braces inside a numbered field would
    // make CodeMirror's parser end the field early instead.
    expect(lspSnippetToCm('${1:${2:inner}}')).toBe('${1:inner}')
  })

  it('leaves a lone dollar alone', () => {
    expect(lspSnippetToCm('price$')).toBe('price$')
  })
})

describe('diagnostics', () => {
  const at = (
    line: number,
    from: number,
    to: number,
    extra: Partial<LspDiagnostic> = {}
  ): LspDiagnostic => ({
    range: { start: { line, character: from }, end: { line, character: to } },
    message: 'boom',
    ...extra
  })

  it('maps severities, defaulting to error', () => {
    expect([1, 2, 3, 4].map(diagnosticSeverity)).toEqual(['error', 'warning', 'info', 'hint'])
    expect(diagnosticSeverity(undefined)).toBe('error')
    expect(diagnosticSeverity(42)).toBe('error')
  })

  it('widens a zero-width range so the mark is visible', () => {
    const [mark] = toCmDiagnostics(doc, [at(1, 4, 4)])
    expect(mark.to).toBe(mark.from + 1)
  })

  it('appends the code to the message', () => {
    const [mark] = toCmDiagnostics(doc, [at(0, 0, 2, { code: 'E0425', source: 'rustc' })])
    expect(mark.message).toBe('boom (E0425)')
    expect(mark.source).toBe('rustc')
  })

  it('drops diagnostics for lines the document no longer has', () => {
    expect(toCmDiagnostics(doc, [at(40, 0, 3)])).toEqual([])
  })

  it('sorts by position, as setDiagnostics requires', () => {
    const marks = toCmDiagnostics(doc, [at(2, 0, 1), at(0, 0, 2), at(1, 4, 8)])
    expect(marks.map((mark) => mark.from)).toEqual(
      [...marks.map((mark) => mark.from)].sort((a, b) => a - b)
    )
  })
})

describe('symbols', () => {
  it('names and illustrates every kind', () => {
    for (let kind = 1; kind <= 26; kind++) {
      expect(symbolKindName(kind)).not.toBe('Symbol')
      expect(symbolKindIcon(kind)).toMatch(/^i-tabler-/)
    }
    expect(symbolKindName(99)).toBe('Symbol')
    expect(symbolKindIcon(99)).toBe('i-tabler-circle-dot')
  })

  it('flattens a hierarchy into depths and container paths', () => {
    const range = { start: { line: 0, character: 0 }, end: { line: 9, character: 0 } }
    const symbols: LspSymbolInformation[] = [
      {
        name: 'Vec',
        kind: 23,
        range,
        selectionRange: range,
        children: [{ name: 'push', kind: 6, range, selectionRange: range }]
      }
    ]

    expect(flattenSymbols(symbols)).toEqual([
      expect.objectContaining({ name: 'Vec', depth: 0, container: '' }),
      expect.objectContaining({ name: 'push', depth: 1, container: 'Vec' })
    ])
  })

  it('accepts the flat SymbolInformation shape servers may send instead', () => {
    const range = { start: { line: 3, character: 0 }, end: { line: 3, character: 8 } }
    const flat = flattenSymbols([
      { name: 'main', kind: 12, containerName: 'crate', location: { uri: 'file:///a.rs', range } }
    ])

    expect(flat).toHaveLength(1)
    expect(flat[0]).toMatchObject({ container: 'crate', depth: 0, uri: 'file:///a.rs' })
    // With no `selectionRange`, the whole range stands in for the name.
    expect(flat[0].selectionRange).toEqual(range)
  })

  it('skips a symbol with no range at all rather than guessing one', () => {
    expect(flattenSymbols([{ name: 'ghost', kind: 12 }])).toEqual([])
  })
})
