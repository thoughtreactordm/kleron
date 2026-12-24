/**
 * Replaces `codemirror-json-schema`'s markdown module. Upstream boots a shiki highlighter on every
 * start; it never worked and would throw on the first code fence, so it is dropped. Not
 * `@renderer/utils/markdown`: settings need plain markdown, not file pills or wikilinks.
 */

import MarkdownIt from 'markdown-it'

const renderer = new MarkdownIt({ linkify: true, typographer: true })

export function renderMarkdown(markdown: string, inline = true): string {
  return inline ? renderer.renderInline(markdown) : renderer.render(markdown)
}
