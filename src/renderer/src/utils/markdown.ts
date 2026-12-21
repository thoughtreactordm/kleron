import MarkdownIt from 'markdown-it'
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
 * The renderer for language-server prose — hover tooltips and completion
 * documentation.
 *
 * It differs from the chat renderer in one way: `breaks: true`. Server
 * documentation is generated, not authored, and the generators emit a paragraph
 * per line rather than blank-line-separated markdown — Godot's engine docs and
 * `##` comments both arrive as `line\nline\nline`. Collapsing those (the
 * markdown default, and correct for prose a human wrote) turns a structured
 * description into one run-on paragraph.
 */
const mdDocs = createRenderer(true)

/**
 * Familiar's renderer (spec-familiar-sidekick §4.7): the docs pipeline plus
 * object-reference chips for files, `[[docs]]`, cards, artifacts, delegate
 * jobs, runs, requests and tools. Its file refs are drawn as the same chip.
 */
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

/**
 * The wiki's renderer (MarkdownViewer): wikilinks and callouts, without the
 * chat file-ref chips, so neither syntax bleeds into the other surface.
 */
const wikiMd = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: false
})
  .use(taskLists, { enabled: false, label: false })
  .use(safeHtmlPlugin)
  .use(wikilinkPlugin)

/** Every instance `syncMarkdownTheme` re-highlights: the one theme-sync path. */
const renderers = [md, mdDocs, mdFamiliar, wikiMd]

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
    // Grammars load on demand (utils/shiki.ts): a fence whose grammar is not
    // loaded yet renders plain and starts the load; `trackGrammars` re-renders
    // it once the grammar lands. Unknown languages stay plain, never throwing
    // mid-render (which would dump the whole document as plaintext).
    const highlight = renderer.options.highlight!
    renderer.options.highlight = (code, lang, attrs) =>
      highlight(code, highlightLanguageNow(lang), attrs)
  }
}

/**
 * Read inside every render entry point: a computed that renders markdown then
 * re-runs when a grammar finishes loading, turning plain fences highlighted.
 */
function trackGrammars(): void {
  void grammarEpoch.value
}

export async function initMarkdown(): Promise<void> {
  applyHighlighting(await getHighlighter(), currentTheme.value)
}

/** Re-register highlighting under `theme`, which must already be loaded. */
export async function syncMarkdownTheme(theme: string): Promise<void> {
  applyHighlighting(await getHighlighter(), theme)
}

function unwrapWholeFence(text: string): string {
  const trimmed = text.trim()
  const match = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*)\n```\s*$/i)
  return match ? match[1] : text
}

const CODE_COPY_BTN =
  `<button class="code-copy-btn" aria-label="Copy code">` +
  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon-copy"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>` +
  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon-check"><polyline points="20 6 9 17 4 12"/></svg>` +
  `</button>`

/**
 * Spin off a side chat from this code block (WS65-3). Hidden unless the
 * markdown container opts in with `chat-markdown--spin-off`, so it only shows
 * where a handler exists (an assistant reply in a space chat).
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

/**
 * Wrap rendered GFM tables in an overflow-x scroll container so wide tables
 * scroll horizontally instead of crushing columns, and rounded borders clip
 * cleanly (CSS `border-collapse: collapse` ignores `border-radius`).
 */
function wrapTables(html: string): string {
  return html
    .replace(/<table\b([^>]*)>/g, '<div class="chat-table-wrapper"><table$1>')
    .replace(/<\/table>/g, '</table></div>')
}

/**
 * Markdown for surfaces that are not chat messages — LSP hover tooltips and
 * completion documentation.
 *
 * Same pipeline (and so the same Shiki theme and file-ref handling), minus the
 * copy buttons: those are wired to a click handler that only exists inside a
 * message bubble, so anywhere else they render as chrome that does nothing.
 */
export function renderMarkdownPlain(text: string): string {
  trackGrammars()
  try {
    return mdDocs.render(unwrapWholeFence(text))
  } catch (err) {
    console.error('[renderMarkdownPlain] markdown render failed, falling back to plaintext:', err)
    return `<p style="white-space: pre-wrap">${mdDocs.utils.escapeHtml(text)}</p>`
  }
}

/**
 * Familiar's text (feed, request threads, run summaries, the brief) with its
 * object references as chips. `env` says which ids are real and which run
 * the text belongs to; FamiliarMarkdown.vue handles the chips' clicks.
 */
export function renderFamiliarMarkdown(text: string, env: ObjectRefEnv = {}): string {
  trackGrammars()
  try {
    // A fresh env per render: the link renderers keep depth counters on it.
    return wrapTables(mdFamiliar.render(unwrapWholeFence(text), { ...env }))
  } catch (err) {
    console.error(
      '[renderFamiliarMarkdown] markdown render failed, falling back to plaintext:',
      err
    )
    return `<p style="white-space: pre-wrap">${mdFamiliar.utils.escapeHtml(text)}</p>`
  }
}

/**
 * `opts.chunk` renders one piece of a longer message as-is: a piece that is a
 * single fenced block must stay a code block, not be unwrapped as the whole
 * message's markdown.
 */
export function renderMarkdown(text: string, opts?: { chunk?: boolean }): string {
  trackGrammars()
  try {
    return wrapTables(injectCodeCopyButtons(md.render(opts?.chunk ? text : unwrapWholeFence(text))))
  } catch (err) {
    // A markdown-it parse failure must never blank the message bubble. Vue
    // aborts a component's render if its render function throws, so an
    // unguarded throw here would leave the message completely empty even
    // though all the content is present. Fall back to escaped plaintext.
    console.error('[renderMarkdown] markdown render failed, falling back to plaintext:', err)
    const escaped = md.utils.escapeHtml(text)
    return `<p style="white-space: pre-wrap">${escaped}</p>`
  }
}

// ---------------------------------------------------------------------------
// Obsidian callouts: `> [!note] Title` blockquotes → styled callout blocks.
// ---------------------------------------------------------------------------
// markdown-it-container isn't a dependency, and callouts ride on blockquote
// syntax anyway, so we post-process the rendered HTML: a leading
// `[!type] optional title` inside a <blockquote> becomes a <div class="wiki-callout">.
// The `[!type] title` marker opens the first <p>; markdown-it joins the title
// line and any following body lines into that one paragraph (soft `\n` breaks).
// We capture the whole paragraph, peel the marker + title off the first line,
// and keep the remaining body text inside the callout.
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
      // Re-open the blockquote as a div; the matching </blockquote> is swapped
      // by the close pass below. We tag the open div so the close pass can find it.
      return `<div class="wiki-callout wiki-callout--${type}" data-callout="${type}">${heading}<div class="wiki-callout__body">${lead}`
    })
    // Close the nearest blockquote that followed an opened callout div. Because
    // callouts don't nest in practice, a single forward replacement is enough.
    out = out.replace('</blockquote>', '</div></div>')
  }
  return out
}

/**
 * Render wiki markdown to HTML with the supplied synchronous styling resolver.
 * Falls back to escaped plaintext on parse failure (never blanks the view).
 */
export function renderWikiMarkdown(text: string, resolve?: WikilinkResolver): string {
  trackGrammars()
  try {
    const env: WikilinkEnv = { wikiResolve: resolve }
    return transformCallouts(wikiMd.render(text, env))
  } catch (err) {
    console.error('[renderWikiMarkdown] render failed, falling back to plaintext:', err)
    const escaped = wikiMd.utils.escapeHtml(text)
    return `<p style="white-space: pre-wrap">${escaped}</p>`
  }
}
