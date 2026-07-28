import MarkdownIt from 'markdown-it'
import { fromHighlighter } from '@shikijs/markdown-it'
import taskLists from 'markdown-it-task-lists'
import { fileRefPlugin } from './markdownFileRef'
import { getHighlighter, currentTheme, MARKDOWN_HIGHLIGHT_OPTIONS } from './shiki'

const md = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: false
})
  .use(taskLists, { enabled: false, label: false })
  .use(fileRefPlugin)

export async function initMarkdown(): Promise<void> {
  const highlighter = await getHighlighter()
  md.use(
    fromHighlighter(highlighter, {
      theme: currentTheme.value,
      ...MARKDOWN_HIGHLIGHT_OPTIONS
    })
  )
}

export async function syncMarkdownTheme(): Promise<void> {
  const highlighter = await getHighlighter()
  md.use(
    fromHighlighter(highlighter, {
      theme: currentTheme.value,
      ...MARKDOWN_HIGHLIGHT_OPTIONS
    })
  )
}

function unwrapWholeFence(text: string): string {
  const trimmed = text.trim()
  const match = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*)\n```\s*$/i)
  return match ? match[1] : text
}

const CODE_COPY_BTN =
  `<button class="code-copy-btn" tabindex="-1" aria-label="Copy code">` +
  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon-copy"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>` +
  `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="icon-check"><polyline points="20 6 9 17 4 12"/></svg>` +
  `</button>`

function injectCodeCopyButtons(html: string): string {
  return html
    .replace(/<pre\b([^>]*)>/g, `<div class="code-block-wrapper">${CODE_COPY_BTN}<pre$1>`)
    .replace(/<\/pre>/g, '</pre></div>')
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
  try {
    return md.render(unwrapWholeFence(text))
  } catch (err) {
    console.error('[renderMarkdownPlain] markdown render failed, falling back to plaintext:', err)
    return `<p style="white-space: pre-wrap">${md.utils.escapeHtml(text)}</p>`
  }
}

export function renderMarkdown(text: string): string {
  try {
    return injectCodeCopyButtons(md.render(unwrapWholeFence(text)))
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
