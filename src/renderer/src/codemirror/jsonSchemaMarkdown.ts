/**
 * The build swaps this in for `codemirror-json-schema`'s markdown module
 * (`scripts/viteJsonSchemaMarkdownShim.ts`), which boots a shiki highlighter that never worked. Not
 * `@renderer/utils/markdown`: settings need plain markdown, not file pills or wikilinks.
 */

import MarkdownIt from 'markdown-it'

const renderer = new MarkdownIt({ linkify: true, typographer: true })

export function renderMarkdown(markdown: string, inline = true): string {
  return inline ? renderer.renderInline(markdown) : renderer.render(markdown)
}
