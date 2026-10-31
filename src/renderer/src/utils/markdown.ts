import MarkdownIt from 'markdown-it'
import { fromHighlighter } from '@shikijs/markdown-it'
import taskLists from 'markdown-it-task-lists'
import { fileRefPlugin, type FileRefOptions } from './markdownFileRef'
import { wikilinkPlugin } from './markdownWikilink'
import { objectRefChip, objectRefPlugin, type ObjectRefEnv } from './markdownObjectRef'
import { getHighlighter, currentTheme, MARKDOWN_HIGHLIGHT_OPTIONS } from './shiki'

function createRenderer(breaks: boolean, fileRefs: FileRefOptions = {}): MarkdownIt {
  return new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
    breaks
  })
    .use(taskLists, { enabled: false, label: false })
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

const renderers = [md, mdDocs, mdFamiliar]

function applyHighlighting(highlighter: Awaited<ReturnType<typeof getHighlighter>>): void {
  for (const renderer of renderers) {
    renderer.use(
      fromHighlighter(highlighter, {
        theme: currentTheme.value,
        ...MARKDOWN_HIGHLIGHT_OPTIONS
      })
    )
  }
}

export async function initMarkdown(): Promise<void> {
  applyHighlighting(await getHighlighter())
}

export async function syncMarkdownTheme(): Promise<void> {
  applyHighlighting(await getHighlighter())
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
  try {
    // A fresh env per render: the link renderers keep depth counters on it.
    return mdFamiliar.render(unwrapWholeFence(text), { ...env })
  } catch (err) {
    console.error(
      '[renderFamiliarMarkdown] markdown render failed, falling back to plaintext:',
      err
    )
    return `<p style="white-space: pre-wrap">${mdFamiliar.utils.escapeHtml(text)}</p>`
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
