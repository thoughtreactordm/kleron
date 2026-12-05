// =============================================================================
// Jira ADF (Atlassian Document Format) & Server/DC Wiki Markup -> Markdown
// =============================================================================
// Pure, Electron-free converter used by JiraAdapter to turn Jira Cloud v3 ADF
// JSON documents and Jira Server/DC wiki-markup strings into clean Markdown
// for MarkdownViewer (spec-kanban-v2 §5.2).
// =============================================================================

export interface AdfMark {
  type?: string
  attrs?: Record<string, unknown>
}

export interface AdfNode {
  type?: string
  text?: string
  attrs?: Record<string, unknown>
  marks?: AdfMark[]
  content?: AdfNode[]
}

export interface AdfMediaNodeInfo {
  mediaType: string
  id?: string
  url?: string
  alt?: string
  collection?: string
}

export interface AdfMediaResolved {
  /** Data URI (`data:image/...;base64,...`) or `http(s)` URL. */
  src: string
  /** Alt text or link label. */
  alt?: string
  /** When true, render as a clickable link `[alt](src)` instead of an inline image. */
  asLink?: boolean
}

export interface AdfToMarkdownOptions {
  resolveMedia?: (media: AdfMediaNodeInfo) => AdfMediaResolved | null | undefined
}

const PANEL_LABELS: Record<string, string> = {
  info: 'Info',
  note: 'Note',
  warning: 'Warning',
  error: 'Error',
  success: 'Success',
  tip: 'Tip'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function getChildren(node: AdfNode): AdfNode[] {
  return Array.isArray(node.content) ? node.content.filter(isRecord) : []
}

function getStringAttr(node: AdfNode, key: string): string | undefined {
  const val = node.attrs?.[key]
  return typeof val === 'string' && val.length > 0 ? val : undefined
}

function getNumberAttr(node: AdfNode, key: string): number | undefined {
  const val = node.attrs?.[key]
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined
}

/**
 * Wrap `text` with `open`/`close` markers while keeping leading and trailing
 * whitespace outside the markers (Jira's ADF editor often puts spaces inside
 * marked text runs, which breaks Markdown rendering if left inside delimiters).
 */
function wrapPreservingSpaces(text: string, open: string, close: string): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)
  if (!match) return text
  const [, lead, core, trail] = match
  if (!core) return text
  return `${lead}${open}${core}${close}${trail}`
}

function formatInlineCode(text: string): string {
  // Choose a backtick fence longer than any run of backticks inside the text.
  const matches = text.match(/`+/g)
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0
  const fence = '`'.repeat(maxRun + 1)
  const needsPad =
    text.startsWith('`') ||
    text.endsWith('`') ||
    (text.startsWith(' ') && text.endsWith(' ') && text.trim().length > 0)
  return needsPad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

function formatCodeFence(code: string, language?: string): string {
  const matches = code.match(/`{3,}/g)
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0
  const fence = '`'.repeat(Math.max(3, maxRun + 1))
  const lang = language ? language.trim().replace(/\s+/g, '-') : ''
  return `${fence}${lang}\n${code}\n${fence}`
}

function applyMarks(rawText: string, marks?: AdfMark[]): string {
  if (!Array.isArray(marks) || marks.length === 0) return rawText

  const validMarks = marks.filter(isRecord)
  const hasCode = validMarks.some((m) => m.type === 'code')
  const hasStrong = validMarks.some((m) => m.type === 'strong')
  const hasEm = validMarks.some((m) => m.type === 'em')
  const hasStrike = validMarks.some((m) => m.type === 'strike')
  const linkMark = validMarks.find((m) => m.type === 'link')

  let result = rawText

  if (hasCode) {
    result = formatInlineCode(result)
  } else {
    if (hasStrike) result = wrapPreservingSpaces(result, '~~', '~~')
    if (hasEm) result = wrapPreservingSpaces(result, '*', '*')
    if (hasStrong) result = wrapPreservingSpaces(result, '**', '**')
  }

  if (linkMark && isRecord(linkMark.attrs)) {
    const href = typeof linkMark.attrs.href === 'string' ? linkMark.attrs.href.trim() : ''
    if (href) {
      const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(result)
      if (match && match[2]) {
        result = `${match[1]}[${match[2]}](${href})${match[3]}`
      }
    }
  }

  return result
}

function extractMediaInfo(node: AdfNode): AdfMediaNodeInfo {
  return {
    mediaType: getStringAttr(node, 'type') ?? 'file',
    id: getStringAttr(node, 'id'),
    url: getStringAttr(node, 'url'),
    alt: getStringAttr(node, 'alt'),
    collection: getStringAttr(node, 'collection')
  }
}

function formatResolvedMedia(resolved: AdfMediaResolved, fallbackAlt?: string): string {
  const rawLabel = (resolved.alt ?? fallbackAlt ?? 'image').replace(/[\]\r\n[]+/g, ' ').trim()
  const label = rawLabel || 'image'
  return resolved.asLink ? `[${label}](${resolved.src})` : `![${label}](${resolved.src})`
}

function renderMediaNode(node: AdfNode, options?: AdfToMarkdownOptions): string {
  const info = extractMediaInfo(node)
  const resolved = options?.resolveMedia?.(info)
  if (resolved?.src) {
    return formatResolvedMedia(resolved, info.alt)
  }
  if (info.mediaType === 'external' && info.url) {
    return formatResolvedMedia({ src: info.url, alt: info.alt, asLink: true })
  }
  return ''
}

/** Collect all ADF `media` / `mediaInline` nodes in document order (for pre-fetching attachments). */
export function collectAdfMediaNodes(input: unknown): AdfMediaNodeInfo[] {
  if (!isRecord(input)) return []
  const out: AdfMediaNodeInfo[] = []
  const visit = (node: AdfNode): void => {
    if (node.type === 'media' || node.type === 'mediaInline') {
      out.push(extractMediaInfo(node))
      return
    }
    for (const child of getChildren(node)) {
      visit(child)
    }
  }
  visit(input as AdfNode)
  return out
}

function renderInline(
  nodes: AdfNode[],
  inTableCell = false,
  options?: AdfToMarkdownOptions
): string {
  let out = ''
  for (const node of nodes) {
    switch (node.type) {
      case 'text': {
        const text = typeof node.text === 'string' ? node.text : ''
        const hasCode = Array.isArray(node.marks) && node.marks.some((m) => m?.type === 'code')
        if (!hasCode && /[\r\n]/.test(text)) {
          // Jira's WYSIWYG editor occasionally stores literal `\n` inside a text run (e.g. from
          // paste). Convert each line individually so marks and Markdown hard breaks survive
          // `breaks: false` rendering.
          const lineBreak = inTableCell ? '<br>' : '  \n'
          out += text
            .replace(/\r\n/g, '\n')
            .split('\n')
            .map((segment) => applyMarks(segment, node.marks))
            .join(lineBreak)
        } else {
          out += applyMarks(text, node.marks)
        }
        break
      }
      case 'hardBreak': {
        out += inTableCell ? '<br>' : '  \n'
        break
      }
      case 'mention': {
        const raw = getStringAttr(node, 'text') ?? getStringAttr(node, 'id') ?? ''
        if (raw) {
          out += raw.startsWith('@') ? raw : `@${raw}`
        }
        break
      }
      case 'inlineCard': {
        const url = getStringAttr(node, 'url')
        if (url) {
          const data = isRecord(node.attrs?.data) ? node.attrs.data : undefined
          const label = typeof data?.name === 'string' && data.name.trim() ? data.name.trim() : url
          out += `[${label}](${url})`
        }
        break
      }
      case 'emoji': {
        const text = getStringAttr(node, 'text') ?? getStringAttr(node, 'shortName') ?? ''
        out += text
        break
      }
      case 'status': {
        const text = getStringAttr(node, 'text')
        if (text) out += `\`${text}\``
        break
      }
      case 'date': {
        const ts = getStringAttr(node, 'timestamp')
        if (ts) {
          const ms = Number(ts)
          out += Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : ts
        }
        break
      }
      case 'mediaInline': {
        out += renderMediaNode(node, options)
        break
      }
      default: {
        // Gracefully extract any nested inline content from unknown inline nodes
        const children = getChildren(node)
        if (children.length > 0) {
          out += renderInline(children, inTableCell, options)
        } else if (typeof node.text === 'string') {
          out += node.text
        }
        break
      }
    }
  }
  return out
}

function prefixBlockquote(content: string): string {
  return content
    .split('\n')
    .map((line) => (line.length > 0 ? `> ${line}` : '>'))
    .join('\n')
}

function indentContinuation(text: string, indent: string): string {
  return text
    .split('\n')
    .map((line, idx) => (idx === 0 || line.length === 0 ? line : `${indent}${line}`))
    .join('\n')
}

function renderListItem(
  node: AdfNode,
  marker: string,
  depth: number,
  options?: AdfToMarkdownOptions
): string {
  const children = getChildren(node)
  if (children.length === 0) return `${marker}`.trimEnd()

  const indent = ' '.repeat(marker.length)
  const parts: string[] = []

  for (const child of children) {
    if (child.type === 'bulletList' || child.type === 'orderedList' || child.type === 'taskList') {
      const nested = renderBlock(child, depth + 1, options)
      if (nested) {
        parts.push(
          nested
            .split('\n')
            .map((line) => (line.length > 0 ? `${indent}${line}` : line))
            .join('\n')
        )
      }
    } else {
      const rendered = renderBlock(child, depth, options)
      if (rendered) parts.push(rendered)
    }
  }

  if (parts.length === 0) return ''

  const first = indentContinuation(parts[0], indent)
  if (parts.length === 1) return `${marker}${first}`

  const rest = parts.slice(1).map((part) => {
    // Nested lists already carry `indent` on every line; other blocks need indenting
    const alreadyIndented = part.startsWith(indent)
    return alreadyIndented
      ? part
      : part
          .split('\n')
          .map((line) => (line.length > 0 ? `${indent}${line}` : line))
          .join('\n')
  })

  // Keep nested lists tight against their parent item; separate multi-paragraph items cleanly
  let combined = `${marker}${first}`
  for (let i = 0; i < rest.length; i++) {
    const child = children[i + 1]
    const isNestedList =
      child?.type === 'bulletList' || child?.type === 'orderedList' || child?.type === 'taskList'
    combined += (isNestedList ? '\n' : '\n\n') + rest[i]
  }
  return combined
}

function renderTaskList(node: AdfNode, depth: number, options?: AdfToMarkdownOptions): string {
  const lines: string[] = []
  for (const child of getChildren(node)) {
    if (child.type === 'taskItem') {
      const state = getStringAttr(child, 'state')?.toUpperCase()
      const checked = state === 'DONE' ? 'x' : ' '
      const text = renderInline(getChildren(child), false, options).trim()
      lines.push(`- [${checked}] ${text}`.trimEnd())
    } else if (child.type === 'taskList') {
      const nested = renderTaskList(child, depth + 1, options)
      if (nested) {
        lines.push(
          nested
            .split('\n')
            .map((l) => `  ${l}`)
            .join('\n')
        )
      }
    }
  }
  return lines.join('\n')
}

function renderTableCell(cell: AdfNode, options?: AdfToMarkdownOptions): string {
  const parts: string[] = []
  for (const child of getChildren(cell)) {
    if (child.type === 'paragraph') {
      const inline = renderInline(getChildren(child), true, options).trim()
      if (inline) parts.push(inline)
    } else {
      const block = renderBlock(child, 0, options).trim()
      if (block) parts.push(block.replace(/\n+/g, '<br>'))
    }
  }
  return parts.join('<br>').replace(/\|/g, '\\|')
}

function renderTable(node: AdfNode, options?: AdfToMarkdownOptions): string {
  const rows = getChildren(node).filter((c) => c.type === 'tableRow')
  if (rows.length === 0) return ''

  const matrix: string[][] = []
  let maxCols = 0

  for (const row of rows) {
    const cells = getChildren(row).filter((c) => c.type === 'tableHeader' || c.type === 'tableCell')
    const rendered = cells.map((cell) => renderTableCell(cell, options))
    if (rendered.length > maxCols) maxCols = rendered.length
    matrix.push(rendered)
  }

  if (maxCols === 0) return ''

  const padRow = (cols: string[]): string => {
    const padded = [...cols]
    while (padded.length < maxCols) padded.push('')
    return `| ${padded.join(' | ')} |`
  }

  const lines: string[] = []
  lines.push(padRow(matrix[0]))
  lines.push(`| ${Array(maxCols).fill('---').join(' | ')} |`)
  for (let i = 1; i < matrix.length; i++) {
    lines.push(padRow(matrix[i]))
  }
  return lines.join('\n')
}

function renderBlock(node: AdfNode, depth: number, options?: AdfToMarkdownOptions): string {
  switch (node.type) {
    case 'doc': {
      return renderBlocks(getChildren(node), depth, options)
    }
    case 'paragraph': {
      return renderInline(getChildren(node), false, options).trimEnd()
    }
    case 'heading': {
      const rawLevel = getNumberAttr(node, 'level') ?? 1
      const level = Math.min(6, Math.max(1, Math.round(rawLevel)))
      const text = renderInline(getChildren(node), false, options).trim()
      return text ? `${'#'.repeat(level)} ${text}` : ''
    }
    case 'bulletList': {
      return getChildren(node)
        .filter((c) => c.type === 'listItem')
        .map((item) => renderListItem(item, '- ', depth, options))
        .filter(Boolean)
        .join('\n')
    }
    case 'orderedList': {
      const start = getNumberAttr(node, 'order') ?? 1
      return getChildren(node)
        .filter((c) => c.type === 'listItem')
        .map((item, idx) => renderListItem(item, `${start + idx}. `, depth, options))
        .filter(Boolean)
        .join('\n')
    }
    case 'taskList': {
      return renderTaskList(node, depth, options)
    }
    case 'codeBlock': {
      const lang = getStringAttr(node, 'language')
      const code = getChildren(node)
        .map((c) => (typeof c.text === 'string' ? c.text : ''))
        .join('')
      return formatCodeFence(code, lang)
    }
    case 'blockquote': {
      const inner = renderBlocks(getChildren(node), depth, options)
      return inner ? prefixBlockquote(inner) : ''
    }
    case 'panel': {
      const panelType = getStringAttr(node, 'panelType')?.toLowerCase() ?? 'info'
      const label =
        PANEL_LABELS[panelType] ?? panelType.charAt(0).toUpperCase() + panelType.slice(1)
      const inner = renderBlocks(getChildren(node), depth, options)
      if (!inner) return ''
      const content = inner.includes('\n') ? `**${label}**\n\n${inner}` : `**${label}:** ${inner}`
      return prefixBlockquote(content)
    }
    case 'rule': {
      return '---'
    }
    case 'table': {
      return renderTable(node, options)
    }
    case 'blockCard':
    case 'embedCard': {
      const url = getStringAttr(node, 'url')
      return url ? `[${url}](${url})` : ''
    }
    case 'expand':
    case 'nestedExpand': {
      const title = getStringAttr(node, 'title')
      const inner = renderBlocks(getChildren(node), depth, options)
      if (title && inner) return `**${title}**\n\n${inner}`
      return title ? `**${title}**` : inner
    }
    case 'media': {
      return renderMediaNode(node, options)
    }
    case 'mediaSingle':
    case 'mediaGroup': {
      const children = getChildren(node)
      const renderedMedia = children
        .filter((c) => c.type === 'media')
        .map((m) => renderMediaNode(m, options))
        .filter(Boolean)
      const captionNode = children.find((c) => c.type === 'caption')
      const caption = captionNode
        ? renderInline(getChildren(captionNode), false, options).trim()
        : ''
      const parts: string[] = [...renderedMedia]
      if (caption) parts.push(`*[${caption}]*`)
      return parts.join('\n')
    }
    default: {
      const children = getChildren(node)
      if (children.length > 0) return renderBlocks(children, depth, options)
      if (typeof node.text === 'string') return applyMarks(node.text, node.marks)
      return ''
    }
  }
}

function renderBlocks(nodes: AdfNode[], depth: number, options?: AdfToMarkdownOptions): string {
  const rendered: string[] = []
  for (const node of nodes) {
    const out = renderBlock(node, depth, options)
    if (out.length > 0) rendered.push(out)
  }
  return rendered.join('\n\n')
}

// -----------------------------------------------------------------------------
// Jira Server / Data Center wiki-markup fallback normalizer
// -----------------------------------------------------------------------------

function convertWikiInline(line: string): string {
  let result = line
  // {{monospace}} -> `monospace`
  result = result.replace(/\{\{([^}]+)\}\}/g, (_, inner: string) => formatInlineCode(inner))
  // [label|url] -> [label](url) (avoid touching markdown links or attachments with empty url)
  result = result.replace(/\[([^\]|]+)\|([^\]]+)\]/g, (_, label: string, url: string) => {
    const cleanUrl = url.trim()
    const cleanLabel = label.trim()
    return cleanUrl ? `[${cleanLabel}](${cleanUrl})` : `[${cleanLabel}]`
  })
  // [https://example.com] -> [https://example.com](https://example.com)
  result = result.replace(/\[(https?:\/\/[^\s\]]+)\](?!\()/g, '[$1]($1)')
  return result
}

/**
 * Lightweight normalizer for Jira Server/DC wiki-markup strings (`h1.`–`h6.`,
 * `{code}`, `{noformat}`, `{quote}`, `[label|url]`, `{{mono}}`, `*`/`#` lists).
 */
export function jiraWikiToMarkdown(input: string): string {
  const normalized = input.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const out: string[] = []

  let inCodeBlock = false
  let codeLang = ''
  let codeLines: string[] = []
  let inQuoteBlock = false

  for (const rawLine of lines) {
    // Handle closing of {code} / {noformat}
    if (inCodeBlock) {
      const closeMatch = /^(.*)\{(?:code|noformat)\}\s*$/.exec(rawLine)
      if (closeMatch) {
        if (closeMatch[1]) codeLines.push(closeMatch[1])
        out.push(formatCodeFence(codeLines.join('\n'), codeLang || undefined))
        inCodeBlock = false
        codeLang = ''
        codeLines = []
      } else {
        codeLines.push(rawLine)
      }
      continue
    }

    // Handle single-line {code:...}content{code} or {noformat}content{noformat}
    const inlineCodeBlock = /^\s*\{(code|noformat)(?::([^}]*))?\}(.+)\{\1\}\s*$/.exec(rawLine)
    if (inlineCodeBlock) {
      const params = inlineCodeBlock[2] ?? ''
      const lang = extractCodeLang(params)
      out.push(formatCodeFence(inlineCodeBlock[3], lang))
      continue
    }

    // Handle opening {code} / {code:lang} / {code:title=...|language=ts} / {noformat}
    const openCode = /^\s*\{(code|noformat)(?::([^}]*))?\}\s*(.*)$/.exec(rawLine)
    if (openCode) {
      inCodeBlock = true
      codeLang = extractCodeLang(openCode[2] ?? '')
      codeLines = []
      if (openCode[3]) codeLines.push(openCode[3])
      continue
    }

    // Handle {quote} toggles
    if (/^\s*\{quote\}\s*$/.test(rawLine)) {
      inQuoteBlock = !inQuoteBlock
      continue
    }

    if (inQuoteBlock) {
      const converted = convertWikiInline(rawLine)
      out.push(converted.length > 0 ? `> ${converted}` : '>')
      continue
    }

    // Headings: h1. Title .. h6. Title
    const headingMatch = /^h([1-6])\.\s+(.*)$/.exec(rawLine)
    if (headingMatch) {
      const level = Number(headingMatch[1])
      out.push(`${'#'.repeat(level)} ${convertWikiInline(headingMatch[2].trim())}`)
      continue
    }

    // Horizontal rule: ----
    if (/^-{4,}\s*$/.test(rawLine)) {
      out.push('---')
      continue
    }

    // Bullet lists: *, **, *** (must be followed by space so *bold* is preserved)
    const bulletMatch = /^(\*+)\s+(.*)$/.exec(rawLine)
    if (bulletMatch) {
      const indent = '  '.repeat(bulletMatch[1].length - 1)
      out.push(`${indent}- ${convertWikiInline(bulletMatch[2])}`)
      continue
    }

    // Ordered lists: #, ##, ### (must be followed by space)
    // Note: single `# Heading` is already Markdown if it looks like a heading? In Jira wiki,
    // `# item` is an ordered list item; we convert `# ` / `## ` / `### ` to `1. ` with indent.
    const orderedMatch = /^(#+)\s+(.*)$/.exec(rawLine)
    if (orderedMatch) {
      const indent = '  '.repeat(orderedMatch[1].length - 1)
      out.push(`${indent}1. ${convertWikiInline(orderedMatch[2])}`)
      continue
    }

    // Single-line blockquote: bq. text
    const bqMatch = /^bq\.\s+(.*)$/.exec(rawLine)
    if (bqMatch) {
      out.push(`> ${convertWikiInline(bqMatch[1])}`)
      continue
    }

    out.push(convertWikiInline(rawLine))
  }

  // Flush unclosed code block gracefully
  if (inCodeBlock) {
    out.push(formatCodeFence(codeLines.join('\n'), codeLang || undefined))
  }

  return out.join('\n').trim()
}

function extractCodeLang(params: string): string {
  if (!params) return ''
  const trimmed = params.trim()
  // `{code:javascript}` vs `{code:title=Foo|language=ts}`
  const parts = trimmed.split('|')
  for (const part of parts) {
    const kv = /^(?:language|lang)=(.+)$/i.exec(part.trim())
    if (kv) return kv[1].trim()
  }
  const first = parts[0].trim()
  return first.includes('=') ? '' : first
}

/**
 * Convert a Jira Cloud v3 ADF document (or Jira Server/DC wiki-markup string)
 * into clean Markdown. Safely returns `''` on null, undefined, or malformed input.
 */
export function adfToMarkdown(input: unknown, options?: AdfToMarkdownOptions): string {
  if (input === null || input === undefined) return ''
  if (typeof input === 'string') return jiraWikiToMarkdown(input)
  if (!isRecord(input)) return ''

  const node = input as AdfNode
  return renderBlock(node, 0, options).trim()
}
