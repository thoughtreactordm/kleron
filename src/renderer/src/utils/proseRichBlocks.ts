/**
 * Rich blocks for the Prose panel's TipTap surface (WS27-17): GFM tables,
 * `> [!type]` callouts, and `$…$` / `$$…$$` math.
 *
 * These are the markdown-relevant definitions only: schema, markdown parse and
 * serialize, commands, keys. The fidelity guard runs them headlessly, so they
 * stay free of Vue. The panel layers node views on top (`proseRichBlockViews`).
 *
 * Each block round-trips to portable markdown:
 *
 * - Tables write `| a | b |` rows under a `| --- | :---: |` delimiter row. The
 *   first row is always the header, cells hold inline content only, and `|` in
 *   a cell is escaped.
 * - Callouts keep the Obsidian/GitHub head line (`> [!NOTE]- Title`) as
 *   written, and the body is written the way a blockquote is.
 * - Math keeps its TeX source verbatim, including the newlines inside `$$`.
 *
 * Mermaid needs nothing here: a ```` ```mermaid ```` fence is an ordinary code
 * block, and the panel only previews it.
 */
import { Node, mergeAttributes, nodeInputRule } from '@tiptap/core'
import type { ChainedCommands, JSONContent, MarkdownRendererHelpers } from '@tiptap/core'
import { NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
  isInTable,
  selectedRect,
  tableEditing
} from '@tiptap/pm/tables'

export type TableAlign = 'left' | 'center' | 'right'
export type MathDisplay = 'inline' | 'block'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    proseTable: {
      /** A header row plus `rows - 1` body rows, with the caret in the first cell. */
      insertTable: (options?: { rows?: number; cols?: number }) => ReturnType
      addRowBefore: () => ReturnType
      addRowAfter: () => ReturnType
      addColumnBefore: () => ReturnType
      addColumnAfter: () => ReturnType
      deleteRow: () => ReturnType
      deleteColumn: () => ReturnType
      deleteTable: () => ReturnType
      /** Align the selected columns; `null` writes a plain `---` delimiter. */
      setColumnAlign: (align: TableAlign | null) => ReturnType
    }
    callout: {
      setCallout: (type?: string) => ReturnType
    }
    proseMath: {
      /** Insert an empty math node and select it, so its editor opens. */
      insertMath: (display: MathDisplay) => ReturnType
    }
  }
}

// ── Tables ──────────────────────────────────────────────────────────────────

/** prosemirror-tables finds its nodes by this schema role. */
const TABLE_ROLES: Record<string, string> = {
  table: 'table',
  tableRow: 'row',
  tableHeader: 'header_cell',
  tableCell: 'cell'
}

const ALIGNS: readonly string[] = ['left', 'center', 'right']

/** prosemirror-tables reads colspan/rowspan/colwidth; markdown only has `align`. */
const cellAttributes = {
  colspan: { default: 1 },
  rowspan: { default: 1 },
  colwidth: { default: null, rendered: false },
  align: {
    default: null,
    parseHTML: (el: HTMLElement) => {
      const align = el.style.textAlign || el.getAttribute('align')
      return align && ALIGNS.includes(align) ? align : null
    },
    renderHTML: (attrs: Record<string, unknown>) =>
      attrs.align ? { style: `text-align: ${attrs.align as string}` } : {}
  }
}

const CELL_CLASS = 'border border-default px-3 py-1.5 align-top min-w-16'

const DELIMITERS: Record<string, string> = {
  left: ':---',
  center: ':---:',
  right: '---:'
}

/** One cell's inline markdown, made safe for a single table row. */
function renderCell(cell: JSONContent | undefined, h: MarkdownRendererHelpers): string {
  if (!cell?.content?.length) return ''
  // TipTap never escapes `|`, so every pipe here is literal. GFM unescapes
  // `\|` inside code spans too. A row has no room for line breaks.
  return h
    .renderChildren(cell.content)
    .replace(/\|/g, '\\|')
    .replace(/\s*\n\s*/g, ' ')
    .trim()
}

function renderTable(node: JSONContent, h: MarkdownRendererHelpers): string {
  const rows = node.content ?? []
  if (rows.length === 0) return ''
  const width = Math.max(1, ...rows.map((row) => row.content?.length ?? 0))
  const columns = Array.from({ length: width }, (_, i) => i)
  const line = (cells: string[]): string => `| ${cells.join(' | ')} |`
  const aligns = columns.map((i) => rows[0].content?.[i]?.attrs?.align as string | null)

  return [
    line(columns.map((i) => renderCell(rows[0].content?.[i], h))),
    line(aligns.map((align) => (align && DELIMITERS[align]) || '---')),
    ...rows.slice(1).map((row) => line(columns.map((i) => renderCell(row.content?.[i], h))))
  ].join('\n')
}

interface MarkedTableCell {
  tokens?: JSONContent[]
}

export const ProseTable = Node.create({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  isolating: true,

  extendNodeSchema(extension) {
    const tableRole = TABLE_ROLES[extension.name]
    return tableRole ? { tableRole } : {}
  },

  parseHTML() {
    return [{ tag: 'table' }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      { class: 'my-2.5 overflow-x-auto' },
      [
        'table',
        mergeAttributes(HTMLAttributes, {
          class: 'w-max min-w-1/2 border-collapse text-sm [&_.selectedCell]:bg-primary/10'
        }),
        ['tbody', 0]
      ]
    ]
  },

  markdownTokenName: 'table',

  parseMarkdown(token, h) {
    const align = (token.align ?? []) as (string | null)[]
    const cell = (type: string, c: MarkedTableCell, i: number): JSONContent =>
      h.createNode(type, { align: align[i] ?? null }, h.parseInline(c.tokens ?? []))
    const header = (token.header ?? []) as MarkedTableCell[]
    const body = (token.rows ?? []) as MarkedTableCell[][]
    return h.createNode('table', {}, [
      h.createNode(
        'tableRow',
        {},
        header.map((c, i) => cell('tableHeader', c, i))
      ),
      ...body.map((row) =>
        h.createNode(
          'tableRow',
          {},
          row.map((c, i) => cell('tableCell', c, i))
        )
      )
    ])
  },

  renderMarkdown(node, h) {
    return renderTable(node, h)
  },

  addCommands() {
    return {
      insertTable:
        ({ rows = 3, cols = 3 } = {}) =>
        ({ tr, dispatch, editor }) => {
          const row = (type: string): JSONContent => ({
            type: 'tableRow',
            content: Array.from({ length: cols }, () => ({ type }))
          })
          const table = editor.schema.nodeFromJSON({
            type: 'table',
            content: [
              row('tableHeader'),
              ...Array.from({ length: Math.max(0, rows - 1) }, () => row('tableCell'))
            ]
          })
          if (dispatch) {
            const offset = tr.selection.from + 1
            tr.replaceSelectionWith(table)
              .scrollIntoView()
              .setSelection(TextSelection.near(tr.doc.resolve(offset)))
          }
          return true
        },
      addRowBefore:
        () =>
        ({ state, dispatch }) =>
          addRowBefore(state, dispatch),
      addRowAfter:
        () =>
        ({ state, dispatch }) =>
          addRowAfter(state, dispatch),
      addColumnBefore:
        () =>
        ({ state, dispatch }) =>
          addColumnBefore(state, dispatch),
      addColumnAfter:
        () =>
        ({ state, dispatch }) =>
          addColumnAfter(state, dispatch),
      deleteRow:
        () =>
        ({ state, dispatch }) =>
          deleteRow(state, dispatch),
      deleteColumn:
        () =>
        ({ state, dispatch }) =>
          deleteColumn(state, dispatch),
      deleteTable:
        () =>
        ({ state, dispatch }) =>
          deleteTable(state, dispatch),
      setColumnAlign:
        (align) =>
        ({ state, tr, dispatch }) => {
          if (!isInTable(state)) return false
          if (dispatch) {
            const { map, tableStart, left, right } = selectedRect(state)
            for (let col = left; col < right; col++) {
              for (let row = 0; row < map.height; row++) {
                const pos = tableStart + map.map[row * map.width + col]
                const cell = tr.doc.nodeAt(pos)
                if (cell) tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align })
              }
            }
          }
          return true
        }
    }
  },

  addKeyboardShortcuts() {
    // A GFM cell is one line: Enter and Shift-Enter have nothing to make.
    const inTable = (): boolean => isInTable(this.editor.state)
    return {
      Tab: () => goToNextCell(1)(this.editor.state, this.editor.view.dispatch),
      'Shift-Tab': () => goToNextCell(-1)(this.editor.state, this.editor.view.dispatch),
      Enter: inTable,
      'Shift-Enter': inTable,
      'Mod-Enter': () => inTable() && this.editor.commands.addRowAfter()
    }
  },

  addProseMirrorPlugins() {
    return [tableEditing(), headerRowPlugin()]
  }
})

/**
 * GFM has exactly one header row, the first. Row commands can move header
 * cells into the body (or body cells to the top), so cells are retyped to
 * match their row after every change.
 */
export function headerRowPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((t) => t.docChanged)) return null
      const { tableHeader, tableCell } = state.schema.nodes
      let tr: Transaction | null = null
      state.doc.descendants((node, pos) => {
        if (node.type.name !== 'table') return !node.isTextblock
        node.forEach((row, rowOffset, rowIndex) => {
          const want = rowIndex === 0 ? tableHeader : tableCell
          row.forEach((cell, cellOffset) => {
            if (cell.type === want) return
            tr ??= state.tr
            tr.setNodeMarkup(pos + 1 + rowOffset + 1 + cellOffset, want, cell.attrs)
          })
        })
        return false
      })
      return tr
    }
  })
}

export const ProseTableRow = Node.create({
  name: 'tableRow',
  content: '(tableCell | tableHeader)*',

  parseHTML() {
    return [{ tag: 'tr' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['tr', HTMLAttributes, 0]
  }
})

export const ProseTableHeader = Node.create({
  name: 'tableHeader',
  content: 'inline*',
  isolating: true,

  addAttributes() {
    return cellAttributes
  },

  parseHTML() {
    return [{ tag: 'th' }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'th',
      mergeAttributes(HTMLAttributes, { class: `${CELL_CLASS} bg-elevated font-semibold` }),
      0
    ]
  }
})

export const ProseTableCell = Node.create({
  name: 'tableCell',
  content: 'inline*',
  isolating: true,

  addAttributes() {
    return cellAttributes
  },

  parseHTML() {
    return [{ tag: 'td' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['td', mergeAttributes(HTMLAttributes, { class: CELL_CLASS }), 0]
  }
})

// ── Callouts ────────────────────────────────────────────────────────────────

export interface CalloutTone {
  label: string
  icon: string
  /** A Nuxt UI semantic color. */
  color: 'primary' | 'info' | 'success' | 'warning' | 'error' | 'neutral'
}

/**
 * The types the type menu offers, GitHub's five first. Any other `[!type]`
 * still round-trips; it shows as a note.
 */
export const CALLOUT_TYPES: Record<string, CalloutTone> = {
  note: { label: 'Note', icon: 'i-lucide-info', color: 'info' },
  tip: { label: 'Tip', icon: 'i-lucide-lightbulb', color: 'success' },
  important: { label: 'Important', icon: 'i-lucide-message-square-warning', color: 'primary' },
  warning: { label: 'Warning', icon: 'i-lucide-triangle-alert', color: 'warning' },
  caution: { label: 'Caution', icon: 'i-lucide-octagon-alert', color: 'error' },
  question: { label: 'Question', icon: 'i-lucide-circle-help', color: 'warning' },
  success: { label: 'Success', icon: 'i-lucide-circle-check', color: 'success' },
  danger: { label: 'Danger', icon: 'i-lucide-zap', color: 'error' },
  bug: { label: 'Bug', icon: 'i-lucide-bug', color: 'error' },
  example: { label: 'Example', icon: 'i-lucide-list', color: 'neutral' },
  quote: { label: 'Quote', icon: 'i-lucide-quote', color: 'neutral' }
}

/** Obsidian aliases, so `[!hint]` reads as a tip rather than a plain note. */
const CALLOUT_ALIASES: Record<string, string> = {
  info: 'note',
  abstract: 'note',
  summary: 'note',
  tldr: 'note',
  todo: 'note',
  hint: 'tip',
  check: 'success',
  done: 'success',
  help: 'question',
  faq: 'question',
  attention: 'warning',
  failure: 'danger',
  fail: 'danger',
  missing: 'danger',
  error: 'danger',
  cite: 'quote'
}

export function calloutTone(type: string): CalloutTone {
  const key = type.toLowerCase()
  return CALLOUT_TYPES[key] ?? CALLOUT_TYPES[CALLOUT_ALIASES[key]] ?? CALLOUT_TYPES.note
}

/** `> [!type]` with an optional fold marker and title, on one line. */
const CALLOUT_HEAD = /^ {0,3}> ?\[!([A-Za-z][\w-]*)\]([+-]?)(?:[ \t]+(.*?))?[ \t]*$/
const CALLOUT_START = /(?:^|\n) {0,3}> ?\[!/

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      type: { default: 'note', parseHTML: (el) => el.getAttribute('data-callout') ?? 'note' },
      fold: { default: '', parseHTML: (el) => el.getAttribute('data-fold') ?? '' },
      title: { default: '', parseHTML: (el) => el.getAttribute('data-title') ?? '' }
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-callout': node.attrs.type,
        'data-fold': node.attrs.fold || null,
        'data-title': node.attrs.title || null,
        class: 'my-2.5 rounded-md border border-default px-4 py-2'
      }),
      0
    ]
  },

  markdownTokenizer: {
    name: 'callout',
    level: 'block',
    start(src) {
      const match = CALLOUT_START.exec(src)
      if (!match) return -1
      return match.index + (match[0].startsWith('\n') ? 1 : 0)
    },
    tokenize(src, _tokens, lexer) {
      const lines = src.split('\n')
      const head = CALLOUT_HEAD.exec(lines[0])
      if (!head) return undefined
      // The quote runs while lines keep their `>`; lazy continuation is left
      // to the guard, which sees the difference and keeps the file in source.
      let end = 1
      while (end < lines.length && /^ {0,3}>/.test(lines[end])) end++
      const body = lines
        .slice(1, end)
        .map((line) => line.replace(/^ {0,3}> ?/, ''))
        .join('\n')
      return {
        type: 'callout',
        raw: lines.slice(0, end).join('\n') + (end < lines.length ? '\n' : ''),
        calloutType: head[1],
        fold: head[2],
        title: head[3] ?? '',
        tokens: lexer.blockTokens(body)
      }
    }
  },

  parseMarkdown(token, h) {
    const content = h.parseChildren(token.tokens ?? [])
    return h.createNode(
      'callout',
      { type: token.calloutType, fold: token.fold, title: token.title },
      content.length ? content : [{ type: 'paragraph' }]
    )
  },

  renderMarkdown(node, h) {
    const { type, fold, title } = node.attrs ?? {}
    const head = `> [!${type}]${fold ?? ''}${title ? ` ${title}` : ''}`
    // Written the way StarterKit writes a blockquote.
    const body = (node.content ?? []).map((child, index) =>
      (h.renderChild?.(child, index) ?? h.renderChildren([child]))
        .split('\n')
        .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
        .join('\n')
    )
    const text = body.join('\n>\n')
    // An empty body (one blank paragraph) is just the head line.
    return text && text !== '>' ? `${head}\n${text}` : head
  },

  addCommands() {
    return {
      setCallout:
        (type = 'note') =>
        ({ commands }) =>
          commands.wrapIn(this.name, { type })
    }
  }
})

// ── Math ────────────────────────────────────────────────────────────────────

/**
 * `$…$`: no space just inside either `$`, no digit right after the closing
 * one, and never `$$`. So "costs $5 and $10" stays text.
 */
const INLINE_MATH = /^\$(?!\$)((?:\\[\s\S]|[^\\$])+?)\$(?!\d)/
/** `$$…$$` on lines of their own; the TeX between them is kept verbatim. */
const BLOCK_MATH = /^ {0,3}\$\$([\s\S]*?)\$\$[ \t]*(?:\n|$)/
const BLOCK_MATH_START = /(?:^|\n) {0,3}\$\$/

export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: { default: '', parseHTML: (el) => el.getAttribute('data-latex') ?? '' }
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-math-inline]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-math-inline': '', 'data-latex': node.attrs.latex }),
      `$${node.attrs.latex}$`
    ]
  },

  renderText({ node }) {
    return `$${node.attrs.latex}$`
  },

  markdownTokenizer: {
    name: 'mathInline',
    level: 'inline',
    start: (src) => src.indexOf('$'),
    tokenize(src) {
      const match = INLINE_MATH.exec(src)
      if (!match || /^\s|\s$/.test(match[1])) return undefined
      return { type: 'mathInline', raw: match[0], latex: match[1] }
    }
  },

  parseMarkdown(token, h) {
    return h.createNode('mathInline', { latex: token.latex })
  },

  // An empty `$$` would read back as block math, so an empty node writes nothing.
  renderMarkdown(node) {
    const latex = (node.attrs?.latex as string) ?? ''
    return latex ? `$${latex}$` : ''
  },

  addInputRules() {
    return [
      nodeInputRule({
        find: /(?<![$\\])\$([^\s$](?:[^$]*[^\s$])?)\$$/,
        type: this.type,
        getAttributes: (match) => ({ latex: match[1] })
      })
    ]
  },

  addCommands() {
    return {
      insertMath:
        (display) =>
        ({ chain }) =>
          insertAndSelect(chain(), display === 'inline' ? 'mathInline' : 'mathBlock', {
            latex: display === 'inline' ? '' : '\n\n'
          })
    }
  }
})

export const MathBlock = Node.create({
  name: 'mathBlock',
  group: 'block',
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: { default: '\n\n', parseHTML: (el) => el.getAttribute('data-latex') ?? '\n\n' }
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-math-block]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-math-block': '', 'data-latex': node.attrs.latex }),
      `$$${node.attrs.latex}$$`
    ]
  },

  markdownTokenizer: {
    name: 'mathBlock',
    level: 'block',
    start(src) {
      const match = BLOCK_MATH_START.exec(src)
      if (!match) return -1
      return match.index + (match[0].startsWith('\n') ? 1 : 0)
    },
    tokenize(src) {
      const match = BLOCK_MATH.exec(src)
      if (!match) return undefined
      return { type: 'mathBlock', raw: match[0], latex: match[1] }
    }
  },

  parseMarkdown(token, h) {
    return h.createNode('mathBlock', { latex: token.latex })
  },

  renderMarkdown(node) {
    return `$$${(node.attrs?.latex as string) ?? ''}$$`
  },

  addInputRules() {
    return [
      nodeInputRule({
        find: /^\$\$\s$/,
        type: this.type,
        getAttributes: () => ({ latex: '\n\n' })
      })
    ]
  }
})

/**
 * Insert `name` and select it. TipTap's insertContent leaves the caret after
 * the node (and may swallow an empty paragraph), so the new node is found
 * between the old caret and the new one.
 */
function insertAndSelect(
  chain: ChainedCommands,
  name: string,
  attrs: Record<string, unknown>
): boolean {
  let from = 0
  return chain
    .command(({ tr }) => {
      from = tr.selection.from
      return true
    })
    .insertContent({ type: name, attrs })
    .command(({ tr }) => {
      let found = -1
      tr.doc.nodesBetween(Math.max(0, from - 1), tr.selection.to, (node, pos) => {
        if (node.type.name === name && node.attrs.latex === attrs.latex) found = pos
      })
      if (found >= 0) tr.setSelection(NodeSelection.create(tr.doc, found))
      return true
    })
    .run()
}

/** The markdown-relevant rich block extensions, for `UEditor` and the guard. */
export const PROSE_RICH_BLOCKS = [
  ProseTable,
  ProseTableRow,
  ProseTableHeader,
  ProseTableCell,
  Callout,
  MathInline,
  MathBlock
]

/** Collect every math node's TeX, in document order. */
export function mathSources(doc: JSONContent): string[] {
  const out: string[] = []
  const walk = (node: JSONContent): void => {
    if (node.type === 'mathInline' || node.type === 'mathBlock') {
      out.push(`${node.type}:${(node.attrs?.latex as string) ?? ''}`)
    }
    node.content?.forEach(walk)
  }
  walk(doc)
  return out
}
