// ---------------------------------------------------------------------------
// markdown-it safe HTML allowlist plugin
// ---------------------------------------------------------------------------
// Kleron renders markdown into `v-html` with `html: false` so arbitrary raw
// HTML (including `<script>`, event handlers, and unbackticked type params like
// `<T>` or `<user-id>`) stays escaped as literal text rather than executing or
// disappearing.
//
// Agents and GFM documents still routinely emit a small set of safe semantic
// HTML tags — especially `<details><summary>...</summary>...</details>` for
// collapsible logs/diagnostics, `<br>` inside table cells, and `<kbd>`, `<sub>`,
// `<sup>`, `<mark>`, etc. This plugin parses ONLY that strict allowlist into
// native markdown-it tokens with strictly validated attributes, keeping
// `html: false` intact.
// ---------------------------------------------------------------------------

import type MarkdownIt from 'markdown-it'

// Opening `<details>` or `<details open>` (optional boolean attribute forms only).
const DETAILS_OPEN_RE = /^ {0,3}<details(?:\s+(open)(?:\s*=\s*(?:""|''|"open"|'open'))?)?\s*>/i
const DETAILS_CLOSE_LINE_RE = /^ {0,3}<\/details\s*>[ \t]*$/i
const DETAILS_CLOSE_ANY_RE = /<\/details\s*>/i
const DETAILS_OPEN_NESTED_RE = /^ {0,3}<details(?:\s+open(?:\s*=\s*(?:""|''|"open"|'open'))?)?\s*>/i

const SUMMARY_OPEN_RE = /^<summary\s*>/i
const SUMMARY_CLOSE_RE = /<\/summary\s*>/i

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/

const HR_BLOCK_RE = /^ {0,3}<hr\s*\/?>[ \t]*$/i

// Inline void tags
const BR_INLINE_RE = /^<br\s*\/?>/i

// Allowlisted paired inline tags (all lowercase).
const SAFE_INLINE_TAGS = new Set([
  'kbd',
  'sub',
  'sup',
  'mark',
  'u',
  'ins',
  'del',
  's',
  'b',
  'strong',
  'i',
  'em',
  'small',
  'abbr'
])

// Opening inline tag: `<tag>` with no attributes, except `<abbr title="...">`.
const INLINE_OPEN_RE = /^<([a-z]+)(?:\s+title\s*=\s*(?:"([^"]*)"|'([^']*)'))?\s*>/i
const INLINE_CLOSE_RE = /^<\/([a-z]+)\s*>/i

interface FenceState {
  ch: string
  len: number
}

function matchFenceOpen(line: string): FenceState | null {
  const m = FENCE_OPEN_RE.exec(line)
  if (!m) return null
  if (m[1][0] === '`' && m[2].includes('`')) return null
  return { ch: m[1][0], len: m[1].length }
}

function isFenceClose(line: string, fence: FenceState): boolean {
  const m = FENCE_CLOSE_RE.exec(line)
  return Boolean(m && m[1][0] === fence.ch && m[1].length >= fence.len)
}

function getLine(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  state: any,
  line: number
): string {
  const pos = state.bMarks[line] + state.tShift[line]
  const max = state.eMarks[line]
  return state.src.slice(pos, max)
}

/**
 * Parse an optional `<summary>...</summary>` starting at `text` (already trimmed
 * on the left). Returns the extracted summary text and any trailing remainder
 * on the same line, or `null` if `text` does not open a `<summary>`.
 */
function parseInlineSummary(text: string): { summary: string; rest: string } | null {
  const openMatch = SUMMARY_OPEN_RE.exec(text)
  if (!openMatch) return null
  const afterOpen = text.slice(openMatch[0].length)
  const closeMatch = SUMMARY_CLOSE_RE.exec(afterOpen)
  if (!closeMatch) return null
  return {
    summary: afterOpen.slice(0, closeMatch.index).trim(),
    rest: afterOpen.slice(closeMatch.index + closeMatch[0].length)
  }
}

function detailsBlockRule(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  state: any,
  startLine: number,
  endLine: number,
  silent: boolean
): boolean {
  // Respect indentation rule (4+ spaces is an indented code block).
  if (state.sCount[startLine] - state.blkIndent >= 4) return false

  const rawFirstLine = getLine(state, startLine)
  const openMatch = DETAILS_OPEN_RE.exec(rawFirstLine)
  if (!openMatch) return false

  if (silent) return true

  const isOpen = Boolean(openMatch[1])
  const afterOpen = rawFirstLine.slice(openMatch[0].length).trimStart()

  // Case 1: Single-line `<details>...</details>` (e.g. `<details><summary>A</summary>B</details>`).
  const sameLineClose = DETAILS_CLOSE_ANY_RE.exec(afterOpen)
  if (sameLineClose) {
    const inner = afterOpen.slice(0, sameLineClose.index).trim()
    const summaryParsed = parseInlineSummary(inner)

    const openTok = state.push('safe_details_open', 'details', 1)
    openTok.block = true
    openTok.map = [startLine, startLine + 1]
    if (isOpen) openTok.attrSet('open', '')

    let bodyInline = inner
    if (summaryParsed) {
      const sumOpen = state.push('safe_summary_open', 'summary', 1)
      sumOpen.map = [startLine, startLine + 1]
      const sumContent = state.push('inline', '', 0)
      sumContent.content = summaryParsed.summary
      sumContent.children = []
      state.push('safe_summary_close', 'summary', -1)
      bodyInline = summaryParsed.rest.trim()
    }

    if (bodyInline) {
      const pOpen = state.push('paragraph_open', 'p', 1)
      pOpen.map = [startLine, startLine + 1]
      const pInline = state.push('inline', '', 0)
      pInline.content = bodyInline
      pInline.children = []
      state.push('paragraph_close', 'p', -1)
    }

    const closeTok = state.push('safe_details_close', 'details', -1)
    closeTok.block = true

    state.line = startLine + 1
    return true
  }

  // Case 2: Multi-line `<details>`.
  // Scan forward to find the matching `</details>`, tracking nested `<details>`
  // and skipping fenced code blocks so `</details>` inside code doesn't close us.
  let depth = 1
  let fence: FenceState | null = null
  let closeLine = endLine
  let foundClose = false
  let trailingBeforeClose = ''

  for (let line = startLine + 1; line < endLine; line++) {
    const text = getLine(state, line)
    if (fence) {
      if (isFenceClose(text, fence)) fence = null
      continue
    }
    const maybeFence = matchFenceOpen(text)
    if (maybeFence) {
      fence = maybeFence
      continue
    }
    if (DETAILS_OPEN_NESTED_RE.test(text)) {
      // Only increment depth if the nested `<details>` isn't closed on the same line.
      const nestedAfter = text.replace(DETAILS_OPEN_NESTED_RE, '')
      if (!DETAILS_CLOSE_ANY_RE.test(nestedAfter)) {
        depth++
      }
      continue
    }
    if (DETAILS_CLOSE_LINE_RE.test(text)) {
      depth--
      if (depth === 0) {
        closeLine = line
        foundClose = true
        break
      }
      continue
    }
    const inlineClose = DETAILS_CLOSE_ANY_RE.exec(text)
    if (inlineClose) {
      depth--
      if (depth === 0) {
        closeLine = line
        foundClose = true
        trailingBeforeClose = text.slice(0, inlineClose.index).trim()
        break
      }
    }
  }

  // Extract optional `<summary>...</summary>` either on the opening line or on
  // the first non-blank line inside `<details>`.
  let summaryText: string | null = null
  let firstLineRemainder = ''
  let bodyStartLine = startLine + 1

  if (afterOpen) {
    const inlineSum = parseInlineSummary(afterOpen)
    if (inlineSum) {
      summaryText = inlineSum.summary
      firstLineRemainder = inlineSum.rest.trim()
    } else if (SUMMARY_OPEN_RE.test(afterOpen)) {
      // Multi-line `<summary>` starting on the `<details>` line
      const parts = [afterOpen.replace(SUMMARY_OPEN_RE, '')]
      for (let line = startLine + 1; line < closeLine; line++) {
        const text = getLine(state, line)
        const closeMatch = SUMMARY_CLOSE_RE.exec(text)
        if (closeMatch) {
          parts.push(text.slice(0, closeMatch.index))
          summaryText = parts.join(' ').trim()
          firstLineRemainder = text.slice(closeMatch.index + closeMatch[0].length).trim()
          bodyStartLine = line + 1
          break
        }
        parts.push(text)
      }
    } else {
      firstLineRemainder = afterOpen
    }
  } else {
    // Check the first non-blank line for `<summary>...</summary>`
    let probe = startLine + 1
    while (probe < closeLine && getLine(state, probe).trim() === '') {
      probe++
    }
    if (probe < closeLine) {
      const probeText = getLine(state, probe).trim()
      const inlineSum = parseInlineSummary(probeText)
      if (inlineSum) {
        summaryText = inlineSum.summary
        firstLineRemainder = inlineSum.rest.trim()
        bodyStartLine = probe + 1
      } else if (SUMMARY_OPEN_RE.test(probeText)) {
        const parts = [probeText.replace(SUMMARY_OPEN_RE, '')]
        for (let line = probe + 1; line < closeLine; line++) {
          const text = getLine(state, line)
          const closeMatch = SUMMARY_CLOSE_RE.exec(text)
          if (closeMatch) {
            parts.push(text.slice(0, closeMatch.index))
            summaryText = parts.join(' ').trim()
            firstLineRemainder = text.slice(closeMatch.index + closeMatch[0].length).trim()
            bodyStartLine = line + 1
            break
          }
          parts.push(text)
        }
      }
    }
  }

  const nextLine = foundClose ? closeLine + 1 : endLine

  const openTok = state.push('safe_details_open', 'details', 1)
  openTok.block = true
  openTok.map = [startLine, nextLine]
  if (isOpen) openTok.attrSet('open', '')

  if (summaryText !== null) {
    const sumOpen = state.push('safe_summary_open', 'summary', 1)
    sumOpen.map = [startLine, bodyStartLine]
    const sumContent = state.push('inline', '', 0)
    sumContent.content = summaryText
    sumContent.children = []
    state.push('safe_summary_close', 'summary', -1)
  }

  if (firstLineRemainder) {
    const pOpen = state.push('paragraph_open', 'p', 1)
    const pInline = state.push('inline', '', 0)
    pInline.content = firstLineRemainder
    pInline.children = []
    state.push('paragraph_close', 'p', -1)
    pOpen.map = [startLine, bodyStartLine]
  }

  const oldParent = state.parentType
  const oldLineMax = state.lineMax
  state.parentType = 'container'
  state.lineMax = closeLine

  if (bodyStartLine < closeLine) {
    state.md.block.tokenize(state, bodyStartLine, closeLine)
  }

  state.parentType = oldParent
  state.lineMax = oldLineMax

  if (trailingBeforeClose) {
    const pOpen = state.push('paragraph_open', 'p', 1)
    pOpen.map = [closeLine, closeLine + 1]
    const pInline = state.push('inline', '', 0)
    pInline.content = trailingBeforeClose
    pInline.children = []
    state.push('paragraph_close', 'p', -1)
  }

  const closeTok = state.push('safe_details_close', 'details', -1)
  closeTok.block = true

  state.line = nextLine
  return true
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function hrBlockRule(state: any, startLine: number, _endLine: number, silent: boolean): boolean {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  const rawLine = getLine(state, startLine)
  if (!HR_BLOCK_RE.test(rawLine)) return false
  if (silent) return true

  const tok = state.push('hr', 'hr', 0)
  tok.map = [startLine, startLine + 1]
  tok.markup = rawLine.trim()
  state.line = startLine + 1
  return true
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function safeHtmlInlineRule(state: any, silent: boolean): boolean {
  if (state.src.charCodeAt(state.pos) !== 0x3c /* < */) return false

  const tail = state.src.slice(state.pos)

  // 1. `<br>`, `<br/>`, `<br />`
  const brMatch = BR_INLINE_RE.exec(tail)
  if (brMatch) {
    if (!silent) {
      state.push('hardbreak', 'br', 0)
    }
    state.pos += brMatch[0].length
    return true
  }

  // 2. Closing allowlisted inline tag: `</tag>`
  const closeMatch = INLINE_CLOSE_RE.exec(tail)
  if (closeMatch) {
    const tag = closeMatch[1].toLowerCase()
    if (!SAFE_INLINE_TAGS.has(tag)) return false
    if (!silent) {
      // Emit with nesting 0 during inline scan so stray closing tags never
      // drive `state.level` negative (which crashes markdown-it's balance_pairs).
      // `balanceSafeHtmlInline` promotes matched pairs to nesting 1 / -1.
      const tok = state.push('safe_html_close', tag, 0)
      tok.content = closeMatch[0]
      tok.meta = { tag }
    }
    state.pos += closeMatch[0].length
    return true
  }

  // 3. Opening allowlisted inline tag: `<tag>` (or `<abbr title="...">`)
  const openMatch = INLINE_OPEN_RE.exec(tail)
  if (openMatch) {
    const tag = openMatch[1].toLowerCase()
    if (!SAFE_INLINE_TAGS.has(tag)) return false
    const title = openMatch[2] ?? openMatch[3]
    // Only `<abbr>` accepts the `title` attribute.
    if (title !== undefined && tag !== 'abbr') return false
    if (!silent) {
      const tok = state.push('safe_html_open', tag, 0)
      tok.content = openMatch[0]
      tok.meta = { tag, ...(title !== undefined ? { title } : {}) }
    }
    state.pos += openMatch[0].length
    return true
  }

  return false
}

/**
 * Post-pass over inline tokens: ensures every `safe_html_open` has a matching
 * `safe_html_close`. Unmatched open/close tags are downgraded back to plain
 * `text` tokens so they render as escaped literal text instead of leaking
 * unbalanced HTML into the DOM.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function balanceSafeHtmlInline(state: any): boolean {
  const tokens = state.tokens
  const stack: Array<{ index: number; tag: string }> = []

  const downgradeToText = (index: number): void => {
    const tok = tokens[index]
    tok.type = 'text'
    tok.tag = ''
    tok.nesting = 0
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]
    if (tok.type === 'safe_html_open') {
      stack.push({ index: i, tag: tok.meta.tag })
    } else if (tok.type === 'safe_html_close') {
      const targetTag = tok.meta.tag
      let matchIdx = -1
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].tag === targetTag) {
          matchIdx = s
          break
        }
      }
      if (matchIdx === -1) {
        downgradeToText(i)
      } else {
        // Downgrade any unclosed inner tags above the matched opener.
        for (let s = stack.length - 1; s > matchIdx; s--) {
          downgradeToText(stack[s].index)
        }
        const matchedOpen = tokens[stack[matchIdx].index]
        matchedOpen.nesting = 1
        tok.nesting = -1
        if (matchedOpen.meta.title !== undefined) {
          matchedOpen.attrSet('title', matchedOpen.meta.title)
        }
        stack.length = matchIdx
      }
    }
  }

  // Downgrade any remaining unclosed openers.
  for (const unclosed of stack) {
    downgradeToText(unclosed.index)
  }
  return true
}

export function safeHtmlPlugin(md: MarkdownIt): void {
  md.block.ruler.before('paragraph', 'safe_html_details', detailsBlockRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list']
  })
  md.block.ruler.before('paragraph', 'safe_html_hr', hrBlockRule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list']
  })
  md.inline.ruler.before('html_inline', 'safe_html_inline', safeHtmlInlineRule)
  md.inline.ruler2.push('safe_html_balance', balanceSafeHtmlInline)
}
