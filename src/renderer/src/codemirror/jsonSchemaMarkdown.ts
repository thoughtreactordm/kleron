/**
 * Drop-in replacement for `codemirror-json-schema`'s `dist/utils/markdown.js`
 * (WS16-27). The build swaps it in via `jsonSchemaMarkdownShim` in
 * `scripts/viteJsonSchemaMarkdownShim.ts`.
 *
 * The upstream module renders schema descriptions for hover, completion detail
 * and validation messages, but it also runs a module-level IIFE that boots a
 * shiki v1 highlighter: a nested second copy of shiki plus a 208 KB JavaScript
 * grammar and two themes, loaded on every renderer boot. That highlighter never
 * worked, because it has no regex engine and would throw on the first code
 * fence, and no settings description contains one.
 *
 * This keeps the upstream markdown-it options and drops the highlighter. It is
 * deliberately not `@renderer/utils/markdown`. Settings descriptions want plain
 * markdown, not chat file-ref pills or wikilinks.
 */

import MarkdownIt from 'markdown-it'

const renderer = new MarkdownIt({ linkify: true, typographer: true })

export function renderMarkdown(markdown: string, inline = true): string {
  return inline ? renderer.renderInline(markdown) : renderer.render(markdown)
}
