/**
 * LSP ↔ CodeMirror conversions.
 *
 * Everything the protocol says in its own vocabulary — line/character
 * positions, numeric kind enums, markup unions, snippet syntax, `file://` URIs
 * — translated into what CodeMirror wants. Ported from the old Rust language
 * module, where the same table of mappings sat behind the previous engine's
 * types; nothing here was ever Rust-specific.
 *
 * The module is deliberately **pure**: data in, data out, no IPC, no view, no
 * settings. That is what lets the mappings be unit-tested directly, and it is
 * the reason `client.ts` stays readable — the protocol pedantry lives here.
 */

import { snippet, type Completion } from '@codemirror/autocomplete'
import type { Diagnostic } from '@codemirror/lint'
import type { Text } from '@codemirror/state'
import type {
  LspCompletionItem,
  LspDiagnostic,
  LspPosition,
  LspRange,
  LspSymbolInformation
} from '@shared/lsp'

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

/**
 * LSP position → document offset.
 *
 * Both sides count characters in UTF-16 code units (we negotiate
 * `positionEncodings: ['utf-16']` at initialize), so this is line-start plus
 * character with no re-encoding. Everything is clamped: servers answer against
 * the document version they last saw, which may be shorter than the one on
 * screen, and a jump past the end should land at the end rather than throw.
 */
export function positionToOffset(doc: Text, position: LspPosition): number {
  const lineNumber = Math.min(Math.max(position.line + 1, 1), doc.lines)
  const line = doc.line(lineNumber)
  return Math.min(line.from + Math.max(position.character, 0), line.to)
}

/** Document offset → LSP position. */
export function offsetToPosition(doc: Text, offset: number): LspPosition {
  const clamped = Math.min(Math.max(offset, 0), doc.length)
  const line = doc.lineAt(clamped)
  return { line: line.number - 1, character: clamped - line.from }
}

/** LSP range → a CodeMirror `{ from, to }`, ordered even if the server's was not. */
export function rangeToOffsets(doc: Text, range: LspRange): { from: number; to: number } {
  const a = positionToOffset(doc, range.start)
  const b = positionToOffset(doc, range.end)
  return a <= b ? { from: a, to: b } : { from: b, to: a }
}

// ---------------------------------------------------------------------------
// URIs
// ---------------------------------------------------------------------------

/**
 * OS path → `file://` URI, matching Node's `pathToFileURL` so a URI minted here
 * is the same string the main process would have produced for the same file.
 * That matters because diagnostics come back keyed by URI and have to find
 * their way to the right open document.
 */
export function pathToUri(filePath: string): string {
  const slashed = filePath.replace(/\\/g, '/')
  const absolute = slashed.startsWith('/') ? slashed : `/${slashed}`
  // `encodeURI` leaves `/` and `:` alone (so a Windows drive letter survives)
  // but escapes spaces and non-ASCII. `?` and `#` are not its business and
  // would otherwise be read as query/fragment delimiters.
  return `file://${encodeURI(absolute).replace(/[?#]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

/** `file://` URI → OS path. Non-file URIs are returned untouched. */
export function uriToPath(uri: string): string {
  if (!uri.startsWith('file:')) return uri

  // `file:///a/b`, `file://localhost/a/b` and the bare `file:/a/b` some servers
  // still emit all mean the same thing.
  const withoutScheme = uri.replace(/^file:(\/\/(localhost)?)?/, '')
  let decoded: string
  try {
    decoded = decodeURIComponent(withoutScheme)
  } catch {
    decoded = withoutScheme
  }

  // `/C:/src/a.rs` → `C:/src/a.rs`
  return /^\/[A-Za-z]:/.test(decoded) ? decoded.slice(1) : decoded
}

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------

/**
 * Flatten every shape LSP allows for documentation into one markdown string.
 *
 * `string`, `{ value, kind }`, the deprecated `{ language, value }` and arrays
 * of any of those are all legal answers to the same question, and servers pick
 * differently. A `{ language, value }` entry is a code block that lost its
 * fence somewhere in the protocol's history — put it back.
 */
export function flattenMarkup(value: unknown): string {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(flattenMarkup).filter(Boolean).join('\n\n')
  if (typeof value !== 'object') return String(value)

  const record = value as Record<string, unknown>
  if (typeof record.value === 'string') {
    if (typeof record.language === 'string') {
      return `\`\`\`${record.language}\n${record.value}\n\`\`\``
    }
    return record.value
  }

  return ''
}

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------

/**
 * LSP `CompletionItemKind` → a CodeMirror completion `type`.
 *
 * Every kind lands on one of the twelve types the base library ships an icon
 * for. Inventing type names for the rest (`unit`, `color`, `folder`) would
 * render an empty icon slot for them, and a column of blanks reads worse than
 * an approximate icon.
 */
const COMPLETION_TYPES: Record<number, string> = {
  1: 'text',
  2: 'method',
  3: 'function',
  4: 'method', // Constructor
  5: 'property', // Field
  6: 'variable',
  7: 'class',
  8: 'interface',
  9: 'namespace', // Module
  10: 'property',
  11: 'constant', // Unit
  12: 'constant', // Value
  13: 'enum',
  14: 'keyword',
  15: 'text', // Snippet
  16: 'constant', // Color
  17: 'text', // File
  18: 'variable', // Reference
  19: 'text', // Folder
  20: 'enum', // EnumMember
  21: 'constant',
  22: 'class', // Struct
  23: 'function', // Event
  24: 'keyword', // Operator
  25: 'type' // TypeParameter
}

export function completionType(kind: number | undefined): string {
  return (kind !== undefined && COMPLETION_TYPES[kind]) || 'text'
}

/** The matchable text of a completion label, which may be a rich object. */
export function completionLabel(label: LspCompletionItem['label']): string {
  return typeof label === 'string' ? label : label.label
}

/**
 * The dimmed suffix beside a label — a signature from `labelDetails`, else the
 * item's `detail` (a type, a module path).
 */
export function completionDetail(item: LspCompletionItem): string | undefined {
  if (typeof item.label !== 'string') {
    const combined = [item.label.detail, item.label.description].filter(Boolean).join(' ')
    if (combined) return combined
  }
  return item.detail
}

/**
 * Text a completion inserts, ignoring any range it came with.
 *
 * `textEdit` wins over `insertText` wins over the label, which is the
 * precedence the specification states and the order servers rely on — a
 * rust-analyzer method completion carries its argument list only in the edit.
 */
export function completionInsertText(item: LspCompletionItem): string {
  if (item.textEdit) return item.textEdit.newText
  return item.insertText ?? completionLabel(item.label)
}

/**
 * The document range a completion replaces, when the server named one.
 *
 * An `InsertReplaceEdit` offers two: `insert` grows the identifier, `replace`
 * overwrites the whole thing. We take `replace`, matching what every editor
 * does when the user has not asked otherwise — completing in the middle of an
 * existing name should not leave its tail behind.
 */
export function completionRange(
  doc: Text,
  item: LspCompletionItem
): { from: number; to: number } | null {
  const edit = item.textEdit
  if (!edit) return null
  if ('range' in edit) return rangeToOffsets(doc, edit.range)
  return rangeToOffsets(doc, edit.replace)
}

/** True when the item's text should be expanded as a snippet, not inserted flat. */
export function isSnippet(item: LspCompletionItem): boolean {
  return item.insertTextFormat === 2
}

/**
 * LSP snippet syntax → CodeMirror snippet syntax.
 *
 * The two are close but not the same, and the differences all bite:
 *
 *   - CodeMirror has no bare `$1`; only `${1}` is a field. Left alone, `$1`
 *     inserts literally.
 *   - CodeMirror reads *any* `${…}` and `#{…}` as a field, so a literal brace
 *     in the inserted text has to be backslash-escaped or it silently becomes
 *     a placeholder. (CodeMirror strips those backslashes on insert.)
 *   - Choices (`${1|a,b|}`) and variables (`$TM_FILENAME`) have no equivalent.
 *     A choice collapses to its first option; a variable we cannot resolve
 *     becomes its default text, or nothing.
 *   - Nested placeholders flatten: the inner text survives, its tab stop does
 *     not. A nested stop is rare and losing it beats emitting a `${…}` with
 *     braces inside, which CodeMirror's parser would mis-split.
 */
export function lspSnippetToCm(template: string): string {
  let out = ''
  let index = 0

  const literal = (text: string): string => text.replace(/[{}]/g, (brace) => `\\${brace}`)

  while (index < template.length) {
    const char = template[index]

    // LSP escapes: `\$`, `\}`, `\\`. Anything else after a backslash is literal.
    if (char === '\\' && index + 1 < template.length) {
      out += literal(template[index + 1])
      index += 2
      continue
    }

    if (char !== '$') {
      out += literal(char)
      index += 1
      continue
    }

    // `$1`, `$0`
    const bare = /^\$(\d+)/.exec(template.slice(index))
    if (bare) {
      out += `\${${bare[1]}}`
      index += bare[0].length
      continue
    }

    // `$TM_FILENAME` — an unresolvable variable contributes nothing.
    const bareVariable = /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(template.slice(index))
    if (bareVariable) {
      index += bareVariable[0].length
      continue
    }

    if (template[index + 1] !== '{') {
      out += literal(char)
      index += 1
      continue
    }

    const close = matchingBrace(template, index + 1)
    if (close === -1) {
      // Unbalanced — treat the rest as literal rather than swallowing it.
      out += literal(template.slice(index))
      break
    }

    out += convertPlaceholder(template.slice(index + 2, close))
    index = close + 1
  }

  return out
}

/** Index of the `}` closing the `{` at `open`, honouring nesting and escapes. */
function matchingBrace(template: string, open: number): number {
  let depth = 0
  for (let i = open; i < template.length; i++) {
    const char = template[i]
    if (char === '\\') {
      i += 1
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** The inside of a `${…}`, converted. */
function convertPlaceholder(body: string): string {
  // `${1|one,two|}` — a choice list; the first option is the default.
  const choice = /^(\d+)\|(.*)\|$/s.exec(body)
  if (choice) return `\${${choice[1]}:${flattenPlaceholderText(choice[2].split(',')[0] ?? '')}}`

  // `${1}` / `${1:default}`
  const numbered = /^(\d+)(?::([\s\S]*))?$/.exec(body)
  if (numbered) {
    const text = numbered[2] === undefined ? '' : flattenPlaceholderText(numbered[2])
    return text ? `\${${numbered[1]}:${text}}` : `\${${numbered[1]}}`
  }

  // `${TM_FILENAME}` / `${TM_FILENAME:fallback}` — no variables to resolve
  // against, so the fallback is the whole value.
  const variable = /^[A-Za-z_][A-Za-z0-9_]*(?::([\s\S]*))?$/.exec(body)
  if (variable) return flattenPlaceholderText(variable[1] ?? '').replace(/[{}]/g, '')

  return ''
}

/**
 * Placeholder default text, reduced to something CodeMirror's parser accepts:
 * nested fields become their own default text, and braces are dropped, because
 * the numbered form matches `[^{}]*` and a stray brace would end the field
 * early.
 */
function flattenPlaceholderText(text: string): string {
  const inner = lspSnippetToCm(text).replace(/\\([{}])/g, '$1')
  return inner.replace(/\$\{\d+:?([^{}]*)\}/g, '$1').replace(/[{}]/g, '')
}

/**
 * Rank → `boost`, so an unfiltered popup keeps the server's ordering.
 *
 * CodeMirror sorts by how well a completion matches what was typed and only
 * uses `boost` to break ties — which is exactly the situation after a trigger
 * character, where nothing has been typed, every item ties, and the server's
 * ranking is the only signal there is. Past the first hundred items the
 * ordering stops mattering (nobody scrolls that far without filtering) and the
 * boost flattens to zero rather than clamping everything to the floor.
 */
export function rankBoost(index: number): number {
  return index < 99 ? 99 - index : 0
}

export interface CompletionConversionOptions {
  /** Renders documentation markdown into the info panel. */
  renderInfo?: (markdown: string) => Node
}

/**
 * One LSP completion item → one CodeMirror completion.
 *
 * `apply` is a function rather than a string because three things can happen at
 * once: the edit may replace a range other than the word CodeMirror guessed,
 * the text may be a snippet, and `additionalTextEdits` may add an import at the
 * top of the file. All three have to land in a single transaction, or undo
 * splits into steps the user never made.
 */
export function toCompletion(
  item: LspCompletionItem,
  index: number,
  options: CompletionConversionOptions = {}
): Completion {
  const label = completionLabel(item.label)
  const documentation = flattenMarkup(item.documentation)
  const renderInfo = options.renderInfo

  return {
    label,
    detail: completionDetail(item),
    type: completionType(item.kind),
    // The server already sorted; `sortText` here only keeps CodeMirror from
    // re-sorting alphabetically among equal matches.
    sortText: item.sortText,
    boost: item.preselect ? 99 : rankBoost(index),
    commitCharacters: item.commitCharacters,
    info:
      documentation && renderInfo ? () => renderInfo(documentation) : documentation || undefined,
    apply: (view, _completion, from, to) => {
      const doc = view.state.doc
      const range = completionRange(doc, item) ?? { from, to }
      const insert = completionInsertText(item)
      const extra = (item.additionalTextEdits ?? []).map((edit) => ({
        ...rangeToOffsets(doc, edit.range),
        insert: edit.newText
      }))

      if (!isSnippet(item)) {
        // One transaction: the completion and its auto-import undo together,
        // because as far as the user is concerned they were one action. Every
        // offset in a `ChangeSpec` is relative to the pre-transaction document,
        // so the edits do not need remapping against each other.
        view.dispatch({
          changes: [{ from: range.from, to: range.to, insert }, ...extra],
          selection: { anchor: range.from + insert.length },
          userEvent: 'input.complete'
        })
        return
      }

      // `snippet()` dispatches its own transaction — it has fields to select —
      // so the auto-imports go first and the target range is mapped through
      // them. Skipping that mapping is how an added import line silently shifts
      // a method completion one line down.
      let { from: start, to: end } = range
      if (extra.length > 0) {
        const transaction = view.state.update({ changes: extra })
        view.dispatch(transaction)
        start = transaction.changes.mapPos(start, -1)
        end = transaction.changes.mapPos(end, 1)
      }
      snippet(lspSnippetToCm(insert))(view, null, start, end)
    }
  }
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

const SEVERITIES: Record<number, Diagnostic['severity']> = {
  1: 'error',
  2: 'warning',
  3: 'info',
  4: 'hint'
}

export function diagnosticSeverity(severity: number | undefined): Diagnostic['severity'] {
  return (severity !== undefined && SEVERITIES[severity]) || 'error'
}

/**
 * Server diagnostics → lint marks.
 *
 * Empty ranges are widened to one character: CodeMirror draws nothing for a
 * zero-width mark, so a "missing semicolon" reported at a single point would be
 * invisible everywhere except the gutter. Diagnostics whose range no longer
 * exists in the current document are dropped rather than clamped to the end,
 * where they would pile up on the last line.
 */
export function toCmDiagnostics(doc: Text, diagnostics: LspDiagnostic[]): Diagnostic[] {
  const result: Diagnostic[] = []

  for (const diagnostic of diagnostics) {
    if (diagnostic.range.start.line >= doc.lines) continue

    const { from, to } = rangeToOffsets(doc, diagnostic.range)
    result.push({
      from,
      to: from === to ? Math.min(from + 1, doc.length) : to,
      severity: diagnosticSeverity(diagnostic.severity),
      source: diagnostic.source,
      message:
        diagnostic.code === undefined
          ? diagnostic.message
          : `${diagnostic.message} (${diagnostic.code})`
    })
  }

  // `setDiagnostics` requires them sorted by position.
  return result.sort((a, b) => a.from - b.from || a.to - b.to)
}

// ---------------------------------------------------------------------------
// Symbols
// ---------------------------------------------------------------------------

const SYMBOL_NAMES: Record<number, string> = {
  1: 'File',
  2: 'Module',
  3: 'Namespace',
  4: 'Package',
  5: 'Class',
  6: 'Method',
  7: 'Property',
  8: 'Field',
  9: 'Constructor',
  10: 'Enum',
  11: 'Interface',
  12: 'Function',
  13: 'Variable',
  14: 'Constant',
  15: 'String',
  16: 'Number',
  17: 'Boolean',
  18: 'Array',
  19: 'Object',
  20: 'Key',
  21: 'Null',
  22: 'Enum Member',
  23: 'Struct',
  24: 'Event',
  25: 'Operator',
  26: 'Type Parameter'
}

const SYMBOL_ICONS: Record<number, string> = {
  1: 'i-tabler-file',
  2: 'i-tabler-package',
  3: 'i-tabler-box',
  4: 'i-tabler-package',
  5: 'i-tabler-category',
  6: 'i-tabler-code',
  7: 'i-tabler-tool',
  8: 'i-tabler-tag',
  9: 'i-tabler-hammer',
  10: 'i-tabler-list',
  11: 'i-tabler-plug',
  12: 'i-tabler-code',
  13: 'i-tabler-variable',
  14: 'i-tabler-lock',
  15: 'i-tabler-quote',
  16: 'i-tabler-hash',
  17: 'i-tabler-toggle-left',
  18: 'i-tabler-list-numbers',
  19: 'i-tabler-braces',
  20: 'i-tabler-key',
  21: 'i-tabler-ban',
  22: 'i-tabler-list',
  23: 'i-tabler-category',
  24: 'i-tabler-bolt',
  25: 'i-tabler-percentage',
  26: 'i-tabler-typography'
}

export function symbolKindName(kind: number): string {
  return SYMBOL_NAMES[kind] ?? 'Symbol'
}

export function symbolKindIcon(kind: number): string {
  return SYMBOL_ICONS[kind] ?? 'i-tabler-circle-dot'
}

/** A symbol flattened for a picker: one row, indented by nesting depth. */
export interface FlatSymbol {
  name: string
  kind: number
  detail?: string
  /** Container path (`impl Foo › bar`), for the dimmed second column. */
  container: string
  /** Nesting depth, so the picker can indent rather than lose the tree. */
  depth: number
  range: LspRange
  /** The symbol's own name range when it has one, else its whole range. */
  selectionRange: LspRange
  uri?: string
}

/**
 * Walk `DocumentSymbol` trees (and flat `SymbolInformation` lists) into one
 * ordered list.
 *
 * Servers answer `textDocument/documentSymbol` in either shape depending on
 * whether they honoured `hierarchicalDocumentSymbolSupport`, and a picker wants
 * a list either way — the hierarchy survives as `depth` and `container` rather
 * than as nesting.
 */
export function flattenSymbols(
  symbols: LspSymbolInformation[],
  depth = 0,
  container = ''
): FlatSymbol[] {
  const flat: FlatSymbol[] = []

  for (const symbol of symbols) {
    const range = symbol.range ?? symbol.location?.range
    if (!range) continue

    flat.push({
      name: symbol.name,
      kind: symbol.kind,
      detail: symbol.detail,
      container: container || symbol.containerName || '',
      depth,
      range,
      selectionRange: symbol.selectionRange ?? range,
      uri: symbol.location?.uri
    })

    if (symbol.children?.length) {
      flat.push(
        ...flattenSymbols(
          symbol.children,
          depth + 1,
          container ? `${container} › ${symbol.name}` : symbol.name
        )
      )
    }
  }

  return flat
}
