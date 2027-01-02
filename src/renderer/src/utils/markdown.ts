import { defineChatTableClamp } from './chatTableClamp'
import { createReportBudget, serializeError } from '@shared/diagnostics'
import { diagEvent } from '@renderer/diagnostics/install'
import MarkdownIt from 'markdown-it'

const renderFallbackBudget = createReportBudget(10, 60_000)
function renderFallback(site: string, err: unknown): void {
  if (!renderFallbackBudget(Date.now())) return
  diagEvent(
    'markdown:render',
    'markdown render failed; falling back to plaintext',
    {
      site,
      error: serializeError(err)
    },
    'warn'
  )
}
import { fromHighlighter } from '@shikijs/markdown-it'
import taskLists from 'markdown-it-task-lists'
import { fileRefPlugin, type FileRefOptions } from './markdownFileRef'
import { wikilinkPlugin, type WikilinkEnv, type WikilinkResolver } from './markdownWikilink'
import { objectRefChip, objectRefPlugin, type ObjectRefEnv } from './markdownObjectRef'
import { safeHtmlPlugin } from './markdownSafeHtml'
import { getHighlighter, currentTheme, grammarEpoch, highlightLanguageNow } from './shiki'

function createRenderer(breaks: boolean, fileRefs: FileRefOptions = {}): MarkdownIt {
  return new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
    breaks
  })
    .use(taskLists, { enabled: false, label: false })
    .use(safeHtmlPlugin)
    .use(fileRefPlugin, fileRefs)
}

const md = createRenderer(false)

/**
 * `breaks: true` because generated docs emit one line per paragraph (Godot's do); the markdown
 * default would run them all together.
 */
const mdDocs = createRenderer(true)

const mdFamiliar: MarkdownIt = createRenderer(true, {
  chip: (path, line, env) =>
    objectRefChip(
      mdFamiliar,
      { kind: 'file', target: path, ...(line ? { line: parseInt(line, 10) } : {}) },
      env,
      { mono: true }
    )
})
  .use(wikilinkPlugin)
  .use(objectRefPlugin)

const wikiMd = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: false
})
  .use(taskLists, { enabled: false, label: false })
  .use(safeHtmlPlugin)
  .use(wikilinkPlugin)

const renderers = [md, mdDocs, mdFamiliar, wikiMd]

defineChatTableClamp()

function installFenceLangAttr(renderer: MarkdownIt): void {
  const defaultFence =
    renderer.renderer.rules.fence ??
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))

  renderer.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const html = defaultFence(tokens, idx, options, env, self)
    const rawInfo = tokens[idx]?.info ?? ''
    const lang = rawInfo.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
    if (!lang) return html
    const escaped = renderer.utils.escapeHtml(lang)
    return html.replace(/^<pre\b(?![^>]*\bdata-lang=)/, `<pre data-lang="${escaped}"`)
  }
}

for (const renderer of renderers) {
  installFenceLangAttr(renderer)
}

function applyHighlighting(
  highlighter: Awaited<ReturnType<typeof getHighlighter>>,
  theme: string
): void {
  for (const renderer of renderers) {
    renderer.use(fromHighlighter(highlighter, { theme }))

    // A fence whose grammar isn't loaded renders plain and starts the load; `trackGrammars`
    // re-renders it later. It must never throw mid-render, which would dump the whole document as
    // plaintext.
    const highlight = renderer.options.highlight!
    renderer.options.highlight = (code, lang, attrs) =>
      highlight(code, highlightLanguageNow(lang), attrs)
  }
}

function trackGrammars(): void {
  void grammarEpoch.value
}

export async function initMarkdown(): Promise<void> {
  applyHighlighting(await getHighlighter(), currentTheme.value)
}

export async function syncMarkdownTheme(theme: string): Promise<void> {
  applyHighlighting(await getHighlighter(), theme)
}

function unwrapWholeFence(text: string): string {
  const trimmed = text.trim()
  const match = trimmed.match(/^```(?:markdown|md)\s*\n([\s\S]*)\n```\s*$/i)
  return match ? match[1] : text
}

const CODE_COPY_BTN =
  `<button class="code-copy-btn" aria-label="Copy code">` +
  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon-copy"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>` +
  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon-check"><polyline points="20 6 9 17 4 12"/></svg>` +
  `</button>`

/**
 * Spins off a side chat from this code block. Hidden unless the markdown container opts in with
 * `chat-markdown--spin-off`, so it only shows where a handler exists, such as an assistant reply
 * in a space chat.
 */
const CODE_SPIN_OFF_BTN =
  `<button class="code-spin-off-btn" aria-label="Spin off side chat" title="Spin off side chat">` +
  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/></svg>` +
  `</button>`

function injectCodeCopyButtons(html: string): string {
  return html
    .replace(
      /<pre\b([^>]*)>/g,
      `<div class="code-block-wrapper">${CODE_SPIN_OFF_BTN}${CODE_COPY_BTN}<pre$1>`
    )
    .replace(/<\/pre>/g, '</pre></div>')
}

/** Characters of one word that stay together in a table cell. */
const MAX_UNBROKEN = 24
/** A cell with more text than this keeps a readable width instead of one word per line. */
const LONG_CELL = 20

/** Cut a word where it reads best: after a path separator, else after a dot or dash, else anywhere. */
function breakWord(word: string): string {
  const chars = word.match(/&[#\w]+;|[^]/gu) ?? []
  const long = chars.length > MAX_UNBROKEN
  const pieces = ['']
  let run = 0
  chars.forEach((char, i) => {
    pieces[pieces.length - 1] += char
    run++
    const left = chars.length - 1 - i
    const atSeparator = /[/\\_]/.test(char) && !/[/\\_]/.test(chars[i + 1] ?? '')
    // Not before the last few characters, so a file's extension stays with its name.
    const tooLong = long && left > 5 && run > MAX_UNBROKEN / 2
    const atLimit = tooLong && (/[.-]/.test(char) || run >= MAX_UNBROKEN)
    if (left === 0 || !(atSeparator || atLimit)) return
    pieces.push('')
    run = 0
  })
  // Browsers break after any hyphen, which splits dates and names like `option-1`.
  return pieces
    .map((p) => (/\d-|-\d/.test(p) ? `<span class="whitespace-nowrap">${p}</span>` : p))
    .join('<wbr>')
}

/**
 * A column is never narrower than its longest word, so a path, URL or ID would push the table into
 * scrolling. `<wbr>` lets those wrap and adds nothing to copied text.
 */
function fitCells(table: string): string {
  return table
    .replace(/<(t[hd])\b([^>]*)>([^]*?)<\/\1>/g, (cell, tag, attrs, content: string) =>
      content.replace(/<[^>]*>/g, '').length > LONG_CELL
        ? `<${tag}${attrs} data-long>${content}</${tag}>`
        : cell
    )
    .replace(/(<[^>]*>)|([^\s<]{8,})/g, (word, htmlTag?: string) => htmlTag ?? breakWord(word))
}

/**
 * Wrap rendered GFM tables in an overflow-x scroll container so wide tables scroll horizontally
 * instead of crushing columns, and rounded borders clip cleanly (CSS `border-collapse: collapse`
 * ignores `border-radius`). `chat-table-clamp` folds long tables (see `chatTableClamp.ts`).
 */
function wrapTables(html: string): string {
  return html
    .replace(/<table\b[^]*?<\/table>/g, fitCells)
    .replace(/<table\b([^>]*)>/g, '<chat-table-clamp><div class="chat-table-wrapper"><table$1>')
    .replace(/<\/table>/g, '</table></div></chat-table-clamp>')
}

export function renderMarkdownPlain(text: string): string {
  trackGrammars()
  try {
    return mdDocs.render(unwrapWholeFence(text))
  } catch (err) {
    renderFallback('renderMarkdownPlain', err)
    return `<p style="white-space: pre-wrap">${mdDocs.utils.escapeHtml(text)}</p>`
  }
}

export function renderFamiliarMarkdown(text: string, env: ObjectRefEnv = {}): string {
  trackGrammars()
  try {
    return wrapTables(mdFamiliar.render(unwrapWholeFence(text), { ...env }))
  } catch (err) {
    renderFallback('renderFamiliarMarkdown', err)
    return `<p style="white-space: pre-wrap">${mdFamiliar.utils.escapeHtml(text)}</p>`
  }
}

/**
 * `opts.chunk` renders one piece of a longer message as-is: a piece that is a single fenced
 * block must stay a code block, not be unwrapped as the whole message's markdown.
 */
export function renderMarkdown(text: string, opts?: { chunk?: boolean }): string {
  trackGrammars()
  try {
    return wrapTables(injectCodeCopyButtons(md.render(opts?.chunk ? text : unwrapWholeFence(text))))
  } catch (err) {
    // Vue aborts a render that throws, which would leave the message bubble empty even though its
    // content is there. Fall back to escaped plaintext.
    renderFallback('renderMarkdown', err)
    const escaped = md.utils.escapeHtml(text)
    return `<p style="white-space: pre-wrap">${escaped}</p>`
  }
}

// markdown-it joins a callout's title line and the body lines after it into one paragraph, so
// peel the marker and title off the first line and keep the rest inside the callout.
const CALLOUT_RE = /<blockquote>\s*<p>\[!([a-zA-Z-]+)\]([+-]?)[ \t]*([\s\S]*?)<\/p>/

function transformCallouts(html: string): string {
  let out = html
  let guard = 0
  while (CALLOUT_RE.test(out) && guard++ < 200) {
    out = out.replace(CALLOUT_RE, (_full, rawType: string, _fold: string, body: string) => {
      const type = rawType.toLowerCase()
      const nl = body.indexOf('\n')
      const title = (nl === -1 ? body : body.slice(0, nl)).trim()
      const rest = nl === -1 ? '' : body.slice(nl + 1).trim()
      const heading = title ? `<p class="wiki-callout__title">${title}</p>` : ''
      const lead = rest ? `<p>${rest}</p>` : ''

      return `<div class="wiki-callout wiki-callout--${type}" data-callout="${type}">${heading}<div class="wiki-callout__body">${lead}`
    })

    // Close the nearest blockquote that followed an opened callout div. Because callouts don't nest
    // in practice, a single forward replacement is enough.
    out = out.replace('</blockquote>', '</div></div>')
  }
  return out
}

export function renderWikiMarkdown(text: string, resolve?: WikilinkResolver): string {
  trackGrammars()
  try {
    const env: WikilinkEnv = { wikiResolve: resolve }
    return transformCallouts(wikiMd.render(text, env))
  } catch (err) {
    renderFallback('renderWikiMarkdown', err)
    const escaped = wikiMd.utils.escapeHtml(text)
    return `<p style="white-space: pre-wrap">${escaped}</p>`
  }
}
