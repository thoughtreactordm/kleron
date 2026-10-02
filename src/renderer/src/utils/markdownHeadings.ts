import MarkdownIt from 'markdown-it'
import { splitFrontmatter } from './frontmatter'

export interface MarkdownHeading {
  text: string
  /** 1–6. */
  level: number
  /** 1-based line in the whole file, frontmatter included. */
  line: number
}

// Block parsing only, so code fences, HTML blocks and setext headings are
// classified exactly as a renderer would — a `#` inside a fence is no heading.
const md = new MarkdownIt()

/** Headings of a markdown file, in document order, for a source-view TOC. */
export function markdownHeadings(raw: string): MarkdownHeading[] {
  const { frontmatter, body } = splitFrontmatter(raw)
  const offset = frontmatter.split('\n').length - 1
  const tokens = md.parse(body, {})
  const out: MarkdownHeading[] = []
  tokens.forEach((token, i) => {
    if (token.type !== 'heading_open' || !token.map) return
    const inline = tokens[i + 1]
    // Plain text of the inline children, so `**Bold** title` reads "Bold title".
    const text = (inline?.children ?? [])
      .filter((c) => c.type === 'text' || c.type === 'code_inline')
      .map((c) => c.content)
      .join('')
      .trim()
    out.push({ text, level: Number(token.tag.slice(1)), line: offset + token.map[0] + 1 })
  })
  return out
}
