/**
 * Fidelity guard for the Prose panel's TipTap surface (WS27-4).
 *
 * TipTap re-serializes markdown in its own house style and silently drops what
 * its schema can't represent. Before a git-tracked file opens in WYSIWYG, it is
 * round-tripped headlessly (parse → serialize) and the result classified:
 *
 * - `identical`: only whitespace/line endings differ.
 * - `style`: the same document, written differently (bullet or emphasis
 *   markers, setext headings, indented code, escapes). Safe to edit.
 * - `loss`: content would change. The tab opens in source mode instead.
 *
 * "Same document" is judged by rendering both sides with markdown-it and
 * comparing the HTML, with a construct scan on the original so the banner can
 * name what would be lost (some losses, like reference links, render the same).
 *
 * House style (what Prose writes): `-` bullets, `*` emphasis, `**` strong,
 * ATX headings, fenced code, `---` rules, two-space list indentation, GFM
 * `- [ ]` task items.
 */
import MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'
import { MarkdownManager } from '@tiptap/markdown'
import StarterKit from '@tiptap/starter-kit'
import { Image } from '@tiptap/extension-image'
import { Mention } from '@tiptap/extension-mention'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import type { FidelityReport } from '@renderer/types'
import { splitFrontmatter } from './frontmatter'

/** TipTap `Markdown` options for Prose. `UEditor` and the guard both use them. */
export const PROSE_MARKDOWN_OPTIONS = {
  indentation: { style: 'space' as const, size: 2 },
  markedOptions: { gfm: true }
}

/** Extensions Prose adds on top of `UEditor`'s own. `UEditor` and the guard both use them. */
export const PROSE_EXTENSIONS = [TaskList, TaskItem.configure({ nested: true })]

let manager: MarkdownManager | null = null

/**
 * Mirrors the markdown-relevant extensions `UEditor` installs (StarterKit,
 * Mention) plus `PROSE_EXTENSIONS` and the panel's own Image (useProseImages,
 * which changes only how images display). Keep in step with the panel's
 * `UEditor` props.
 */
function getManager(): MarkdownManager {
  manager ??= new MarkdownManager({
    ...PROSE_MARKDOWN_OPTIONS,
    extensions: [StarterKit, Image, Mention, ...PROSE_EXTENSIONS]
  })
  return manager
}

// linkify: GFM viewers autolink bare URLs, and TipTap writes them as explicit links.
const md = new MarkdownIt({ html: true, linkify: true })

/** Whitespace-insensitive form used to tell `identical` from `style`. */
export function normalizeMarkdown(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

/** TipTap serialization of a markdown body (no frontmatter). */
export function serializeProseBody(body: string): string {
  const m = getManager()
  return m.serialize(m.parse(body))
}

const BLOCK_TAG_RE = /\s*(<\/?(?:li|ul|ol|h[1-6]|blockquote|pre|hr|br)\b[^>]*>)\s*/g

/** HTML for comparison: blind to paragraph wrapping (loose vs tight lists) and layout whitespace. */
function renderComparable(text: string): string {
  return md
    .render(text)
    .replace(/<\/?p>/g, '')
    .replace(/\s+/g, ' ')
    .replace(BLOCK_TAG_RE, '$1')
    .trim()
}

/** Constructs in `body` that TipTap's schema has no place for, by display name. */
function findLostConstructs(body: string): string[] {
  const env: { references?: Record<string, unknown> } = {}
  const tokens = md.parse(body, env)
  const lost = new Set<string>()

  const scan = (list: Token[]): void => {
    list.forEach((token) => {
      if (token.type === 'html_block') lost.add('HTML block')
      else if (token.type === 'html_inline') lost.add('inline HTML')
      else if (token.type === 'table_open') lost.add('table')
      if (token.children) scan(token.children)
    })
  }
  scan(tokens)

  // Footnote definitions parse as references labelled `^…` without a plugin.
  for (const label of Object.keys(env.references ?? {})) {
    lost.add(label.startsWith('^') ? 'footnote' : 'reference link')
  }
  return [...lost]
}

/** Round-trip `raw` (frontmatter is set aside first) and classify the result. */
export function checkFidelity(raw: string): FidelityReport {
  const { body } = splitFrontmatter(raw)
  let serializedBody: string
  try {
    serializedBody = serializeProseBody(body)
  } catch {
    return { kind: 'loss', lost: ["content the editor can't parse"], serializedBody: '' }
  }

  const lost = findLostConstructs(body)
  if (lost.length === 0 && renderComparable(body) !== renderComparable(serializedBody)) {
    lost.push("formatting the editor can't represent")
  }
  if (lost.length > 0) return { kind: 'loss', lost, serializedBody }

  const kind = normalizeMarkdown(body) === normalizeMarkdown(serializedBody) ? 'identical' : 'style'
  return { kind, lost: [], serializedBody }
}
