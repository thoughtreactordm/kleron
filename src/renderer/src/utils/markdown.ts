import MarkdownIt from 'markdown-it'
import highlightjs from 'markdown-it-highlightjs'
import taskLists from 'markdown-it-task-lists'
import { fileRefPlugin } from './markdownFileRef'

/**
 * Markdown renderer for chat output.
 *
 * Why markdown-it instead of marked: marked is a strict CommonMark parser and
 * collapses entire blocks (tables, lists) into empty placeholders when LLM
 * output is even slightly malformed. markdown-it is far more tolerant and is
 * the standard choice for rendering AI-generated markdown.
 *
 * Configured with:
 *  - GFM-equivalent defaults (linkify, html disabled for safety)
 *  - highlight.js syntax highlighting (matches the existing github-dark theme
 *    imported in main.css)
 *  - GFM task list checkboxes
 *  - fileRefPlugin: marks file-path patterns as interactive references
 */
const md = new MarkdownIt({
  html: false, // do NOT trust HTML in LLM output — XSS vector
  linkify: true, // auto-link bare URLs
  typographer: false,
  breaks: false // single newlines are NOT <br>; LLMs use double-newline paragraphs
})
  .use(highlightjs, { inline: true, auto: true })
  .use(taskLists, { enabled: false, label: false })
  .use(fileRefPlugin)

/**
 * Some LLMs wrap their entire markdown response in a ```markdown fence
 * (treating "show me markdown" as "show me the source code"). Detect a
 * whole-text wrap and strip it before parsing.
 */
function unwrapWholeFence(text: string): string {
  const trimmed = text.trim()
  const match = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*)\n```\s*$/i)
  return match ? match[1] : text
}

export function renderMarkdown(text: string): string {
  return md.render(unwrapWholeFence(text))
}
