// utils/streamingMarkdown.ts — splits streaming markdown into stable blocks so
// prose streams live while complex layout blocks (GFM tables, fenced code
// blocks, blockquotes/callouts) hold off with a compact placeholder until
// complete, then fade in once without layout thrash.

export type StreamingBlockKind = 'prose' | 'table' | 'code' | 'blockquote' | 'details'

export interface PendingBlockPlaceholder {
  kind: 'table' | 'code' | 'blockquote' | 'details'
  icon: string
  label: string
  detail?: string
}

export interface StreamingMarkdownBlock {
  kind: StreamingBlockKind
  /** Byte offset in the source markdown string (stable key across flushes). */
  start: number
  /** Exclusive end offset in the source markdown string. */
  end: number
  /** True when this block is complete and can be rendered & cached immutably. */
  closed: boolean
  /** Present only when `closed === false` for a held complex block while streaming. */
  pending?: PendingBlockPlaceholder
}

interface LineInfo {
  start: number
  end: number
  text: string
  hasNewline: boolean
}

const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const BLANK_LINE_RE = /^[ \t]*$/
const LIST_ITEM_RE = /^ {0,3}(?:[-+*]|\d+[.)])[ \t]+/
const BLOCK_OPENER_RE =
  /^ {0,3}(?:#{1,6}[ \t]|`{3,}|~{3,}|>|(?:[-+*]|\d+[.)])[ \t]|<details(?:\s|>))/i
const DETAILS_OPEN_RE = /^( {0,3})<details(?:\s+open(?:\s*=\s*(?:""|''|"open"|'open'))?)?\s*>/i
const DETAILS_CLOSE_RE = /<\/details\s*>/i
const SUMMARY_INLINE_RE = /<summary\s*>([\s\S]*?)<\/summary\s*>/i
const LEADING_PIPE_RE = /^ {0,3}\|/
const UNESCAPED_PIPE_RE = /(?:^|[^\\])\|/
const TABLE_DELIM_RE =
  /^ {0,3}(?:\|[ \t]*:?-{1,}:?[ \t]*\|[ \t]*|\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)+\|?[ \t]*)$/
const TABLE_DELIM_PREFIX_RE = /^ {0,3}\|?[ \t:\-|]*$/
const BLOCKQUOTE_RE = /^ {0,3}>/
const CALLOUT_HEADER_RE = /^ {0,3}>\s*\[!([a-zA-Z-]+)\]/

const LANG_LABELS: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TSX',
  typescript: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JSX',
  javascript: 'JavaScript',
  vue: 'Vue',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  json: 'JSON',
  jsonc: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  md: 'Markdown',
  markdown: 'Markdown',
  sh: 'shell',
  bash: 'bash',
  zsh: 'shell',
  shell: 'shell',
  py: 'Python',
  python: 'Python',
  rs: 'Rust',
  rust: 'Rust',
  go: 'Go',
  sql: 'SQL',
  diff: 'diff',
  xml: 'XML',
  mermaid: 'diagram'
}

function scanLines(text: string): LineInfo[] {
  const lines: LineInfo[] = []
  let i = 0
  while (i < text.length) {
    const nl = text.indexOf('\n', i)
    if (nl === -1) {
      lines.push({ start: i, end: text.length, text: text.slice(i), hasNewline: false })
      break
    }
    const contentEnd = nl > i && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl
    lines.push({ start: i, end: nl + 1, text: text.slice(i, contentEnd), hasNewline: true })
    i = nl + 1
  }
  return lines
}

function codePlaceholder(infoString: string, bodyLineCount: number): PendingBlockPlaceholder {
  const rawLang = infoString.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
  const detail =
    bodyLineCount > 0 ? `${bodyLineCount} ${bodyLineCount === 1 ? 'line' : 'lines'}` : undefined
  if (rawLang === 'mermaid') {
    return {
      kind: 'code',
      icon: 'i-tabler-sitemap',
      label: 'Drawing diagram…',
      ...(detail ? { detail } : {})
    }
  }
  const friendly = LANG_LABELS[rawLang] ?? (rawLang || 'code')
  return {
    kind: 'code',
    icon: 'i-tabler-code-circle',
    label: `Writing ${friendly}…`,
    ...(detail ? { detail } : {})
  }
}

function tablePlaceholder(bodyRowCount: number): PendingBlockPlaceholder {
  const detail =
    bodyRowCount > 0 ? `${bodyRowCount} ${bodyRowCount === 1 ? 'row' : 'rows'}` : undefined
  return {
    kind: 'table',
    icon: 'i-tabler-table',
    label: 'Formatting table…',
    ...(detail ? { detail } : {})
  }
}

function blockquotePlaceholder(firstLine: string): PendingBlockPlaceholder {
  const isCallout = CALLOUT_HEADER_RE.test(firstLine)
  return {
    kind: 'blockquote',
    icon: isCallout ? 'i-tabler-message-2' : 'i-tabler-quote',
    label: isCallout ? 'Formatting callout…' : 'Formatting quote…'
  }
}

function detailsPlaceholder(
  summary: string | undefined,
  bodyLineCount: number
): PendingBlockPlaceholder {
  const detail =
    bodyLineCount > 0 ? `${bodyLineCount} ${bodyLineCount === 1 ? 'line' : 'lines'}` : undefined
  return {
    kind: 'details',
    icon: 'i-tabler-chevron-right',
    label: summary ? `Formatting ${summary}…` : 'Formatting section…',
    ...(detail ? { detail } : {})
  }
}

function isFenceOpen(
  line: string
): { indent: number; ch: string; len: number; info: string } | null {
  const m = FENCE_OPEN_RE.exec(line)
  if (!m) return null
  // A backtick fence's info string cannot hold a backtick (that's inline code).
  if (m[2][0] === '`' && m[3].includes('`')) return null
  return { indent: m[1].length, ch: m[2][0], len: m[2].length, info: m[3] }
}

function isFenceClose(line: string, ch: string, minLen: number): boolean {
  const m = FENCE_CLOSE_RE.exec(line)
  return Boolean(m && m[1][0] === ch && m[1].length >= minLen)
}

/**
 * Split markdown into an ordered list of prose and complex blocks (fenced code
 * blocks, GFM tables, blockquotes/callouts).
 *
 * When `streaming` is `true`, an incomplete complex block at the tail is marked
 * `closed: false` with a `pending` placeholder descriptor so callers can avoid
 * rendering partial tables/fences/blockquotes until they close. When `streaming`
 * is `false`, every block is marked `closed: true`.
 */
export function splitStreamingMarkdown(text: string, streaming: boolean): StreamingMarkdownBlock[] {
  if (!text) return []
  const lines = scanLines(text)
  const blocks: StreamingMarkdownBlock[] = []

  let proseStart = -1
  let proseEnd = -1
  let prevWasList = false

  const flushProse = (closed: boolean): void => {
    if (proseStart === -1) return
    blocks.push({ kind: 'prose', start: proseStart, end: proseEnd, closed })
    proseStart = -1
    proseEnd = -1
  }

  const pushProseLine = (line: LineInfo): void => {
    if (proseStart === -1) proseStart = line.start
    proseEnd = line.end
    if (BLANK_LINE_RE.test(line.text)) {
      prevWasList = false
    } else if (LIST_ITEM_RE.test(line.text)) {
      prevWasList = true
    } else if (!line.text.startsWith('  ') && !line.text.startsWith('\t')) {
      prevWasList = false
    }
  }

  let idx = 0
  while (idx < lines.length) {
    const line = lines[idx]

    // 0. Collapsible `<details>...</details>` block (may contain code fences,
    // tables, blockquotes, or nested `<details>`, so keep it in one chunk).
    const detailsOpen = DETAILS_OPEN_RE.exec(line.text)
    if (detailsOpen && (detailsOpen[1].length === 0 || !prevWasList)) {
      flushProse(true)
      const blockStart = line.start
      let blockEnd = line.end
      let j = idx + 1
      let closed = false
      let bodyLines = 0

      const afterFirstOpen = line.text.slice(detailsOpen[0].length)
      let summary = SUMMARY_INLINE_RE.exec(afterFirstOpen)?.[1]?.trim() || undefined

      if (DETAILS_CLOSE_RE.test(afterFirstOpen)) {
        // Single-line `<details>...</details>`
        if (!streaming || line.hasNewline) {
          closed = true
        }
      } else {
        let depth = 1
        let innerFence: { ch: string; len: number } | null = null

        while (j < lines.length) {
          const cur = lines[j]
          blockEnd = cur.end

          if (innerFence) {
            if (isFenceClose(cur.text, innerFence.ch, innerFence.len)) {
              innerFence = null
            } else {
              bodyLines++
            }
            j++
            continue
          }

          const maybeFence = isFenceOpen(cur.text)
          if (maybeFence) {
            innerFence = { ch: maybeFence.ch, len: maybeFence.len }
            j++
            continue
          }

          if (!summary) {
            const m = SUMMARY_INLINE_RE.exec(cur.text)
            if (m?.[1]?.trim()) summary = m[1].trim()
          }

          const nestedOpen = DETAILS_OPEN_RE.exec(cur.text)
          if (nestedOpen) {
            const afterNested = cur.text.slice(nestedOpen[0].length)
            if (!DETAILS_CLOSE_RE.test(afterNested)) {
              depth++
            }
            bodyLines++
            j++
            continue
          }

          if (DETAILS_CLOSE_RE.test(cur.text)) {
            depth--
            if (depth === 0) {
              if (!streaming || cur.hasNewline) {
                closed = true
                j++
                break
              }
            }
          } else if (!BLANK_LINE_RE.test(cur.text)) {
            bodyLines++
          }
          j++
        }
      }

      if (!closed && !streaming) closed = true
      blocks.push({
        kind: 'details',
        start: blockStart,
        end: blockEnd,
        closed,
        ...(!closed ? { pending: detailsPlaceholder(summary, bodyLines) } : {})
      })
      prevWasList = false
      idx = j
      continue
    }

    // 1. Fenced code block (top-level: column 0, or indented 0-3 outside a list)
    const fence = isFenceOpen(line.text)
    if (fence && (fence.indent === 0 || !prevWasList)) {
      flushProse(true)
      const blockStart = line.start
      let j = idx + 1
      let closed = false
      let blockEnd = line.end
      let bodyLines = 0

      while (j < lines.length) {
        const cur = lines[j]
        blockEnd = cur.end
        if (isFenceClose(cur.text, fence.ch, fence.len)) {
          // While streaming, wait for the closing fence's trailing newline so a
          // longer fence opener (e.g. ````) doesn't prematurely match.
          if (!streaming || cur.hasNewline) {
            closed = true
            j++
            break
          }
        } else {
          bodyLines++
        }
        j++
      }

      if (!closed && !streaming) closed = true
      blocks.push({
        kind: 'code',
        start: blockStart,
        end: blockEnd,
        closed,
        ...(!closed ? { pending: codePlaceholder(fence.info, bodyLines) } : {})
      })
      prevWasList = false
      idx = j
      continue
    }

    // 2. GFM pipe table (leading `|`, or header containing `|` followed by delimiter row)
    const startsWithPipe = LEADING_PIPE_RE.test(line.text)
    const hasHeaderPipe = startsWithPipe || UNESCAPED_PIPE_RE.test(line.text)
    const nextLine = idx + 1 < lines.length ? lines[idx + 1] : null
    const nextIsDelim = nextLine !== null && TABLE_DELIM_RE.test(nextLine.text)
    const nextCouldBeDelim =
      streaming &&
      nextLine !== null &&
      !nextLine.hasNewline &&
      TABLE_DELIM_PREFIX_RE.test(nextLine.text) &&
      nextLine.text.trim().length > 0

    // Hold a single leading-pipe line at EOF while streaming so raw `| A | B |`
    // doesn't flash as a paragraph before the delimiter row arrives.
    const trailingPipeCandidate =
      streaming && startsWithPipe && (nextLine === null || nextCouldBeDelim)

    if ((hasHeaderPipe && nextIsDelim) || trailingPipeCandidate) {
      flushProse(true)
      const blockStart = line.start
      let blockEnd = line.end
      let j = idx + 1
      let bodyRows = 0
      let closed = false

      if (nextIsDelim && nextLine) {
        blockEnd = nextLine.end
        j = idx + 2
        while (j < lines.length) {
          const cur = lines[j]
          if (BLANK_LINE_RE.test(cur.text)) {
            closed = true
            break
          }
          if (!cur.hasNewline && streaming) {
            // If the partial line clearly starts a new non-table block, close
            // the table before it so the table fades in immediately.
            if (BLOCK_OPENER_RE.test(cur.text) && !LEADING_PIPE_RE.test(cur.text)) {
              closed = true
              break
            }
            blockEnd = cur.end
            if (UNESCAPED_PIPE_RE.test(cur.text)) bodyRows++
            j++
            break
          }
          if (!UNESCAPED_PIPE_RE.test(cur.text)) {
            closed = true
            break
          }
          blockEnd = cur.end
          bodyRows++
          j++
        }
      } else if (nextLine) {
        blockEnd = nextLine.end
        j = idx + 2
      }

      if (!closed && !streaming) closed = true
      blocks.push({
        kind: 'table',
        start: blockStart,
        end: blockEnd,
        closed,
        ...(!closed ? { pending: tablePlaceholder(bodyRows) } : {})
      })
      prevWasList = false
      idx = j
      continue
    }

    // 3. Blockquote / callout (`> ...`)
    if (BLOCKQUOTE_RE.test(line.text)) {
      flushProse(true)
      const blockStart = line.start
      let blockEnd = line.end
      let j = idx + 1
      let closed = false

      while (j < lines.length) {
        const cur = lines[j]
        if (BLANK_LINE_RE.test(cur.text)) {
          closed = true
          break
        }
        if (BLOCKQUOTE_RE.test(cur.text)) {
          blockEnd = cur.end
          j++
          continue
        }
        if (!cur.hasNewline && streaming && !BLOCK_OPENER_RE.test(cur.text)) {
          // A partial non-opener line at EOF might still become `>` or lazy-continue.
          blockEnd = cur.end
          j++
          break
        }
        closed = true
        break
      }

      if (!closed && !streaming) closed = true
      blocks.push({
        kind: 'blockquote',
        start: blockStart,
        end: blockEnd,
        closed,
        ...(!closed ? { pending: blockquotePlaceholder(line.text) } : {})
      })
      prevWasList = false
      idx = j
      continue
    }

    // 4. Normal prose line
    pushProseLine(line)
    idx++
  }

  flushProse(!streaming)
  return blocks
}
