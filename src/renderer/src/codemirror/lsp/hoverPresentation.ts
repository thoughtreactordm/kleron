// Splits a language server's hover markdown into signature, prose and provenance, so the tooltip
// can style each. Untagged code blocks take the document's language. Pure string work with no DOM,
// so it unit-tests directly.

/**
 * Taken apart rather than left as markdown. markdown-it's default validateLink refuses file: URLs,
 * so Godot's Defined-in link would render as raw source. Split out, the tooltip shows the readable
 * label and opens the target through the editor's own opener.
 */
export interface HoverOrigin {
  /** Words before the link — "Defined in". Empty when the line is just a link. */
  prefix: string
  /** The link's visible text; Godot uses the `res://` path. */
  label: string
  /** The link target, typically a `file://` URI. */
  target: string
}

export interface HoverPresentation {
  /**
   * The signature, always as a fenced block tagged with a language when one
   * could be determined. Null when the hover opens with prose instead.
   */
  signature: string | null
  body: string
  /** A trailing provenance link, taken apart; null when there was none. */
  origin: HoverOrigin | null
}

const LEADING_FENCE = /^```([A-Za-z0-9+#_-]*)[^\n]*\n([\s\S]*?)\r?\n?```[ \t]*(?:\n|$)/

/**
 * A leading indented code block — one tab or four spaces, the markdown spelling
 * Godot uses for its signatures.
 */
const LEADING_INDENTED = /^(?:(?:\t| {4})[^\n]*(?:\n|$))+/

/**
 * A final paragraph that is essentially just a link. The prefix allowance
 * covers "Defined in " and its equivalents without matching a real sentence
 * that happens to end in a link.
 */
const PROVENANCE = /^([^\n[\]]{0,24})\[([^\]\n]+)\]\(([^)\s]+)\)[.\s]*$/

function dedent(block: string): string {
  return block
    .split('\n')
    .map((line) => line.replace(/^(?:\t| {4})/, ''))
    .join('\n')
    .replace(/\s+$/, '')
}

/**
 * Re-emits `code` as a fenced block, tagged with `lang` when there is one. The fence grows past
 * the longest line-initial backtick run, since only those can close it. Inline backticks are
 * harmless.
 */
function fence(code: string, lang: string | null): string {
  const longestRun = [...code.matchAll(/^`+/gm)].reduce((max, m) => Math.max(max, m[0].length), 0)
  const ticks = '`'.repeat(Math.max(3, longestRun + 1))
  return `${ticks}${lang ?? ''}\n${code}\n${ticks}`
}

/**
 * Splits a server's hover markdown into signature, prose and provenance. `language` only tags a
 * code block the server left untagged. An explicit server tag always wins, since it may differ, as
 * with a Vue hover quoting TypeScript.
 */
export function presentHover(markdown: string, language?: string | null): HoverPresentation {
  // Trailing whitespace and leading *blank lines* go, but not leading
  // indentation: one tab is the entire signal that Godot's signature is a code
  // block, and `trim()` would eat it.
  let rest = markdown.replace(/\r\n/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '')
  let signature: string | null = null

  const fenced = LEADING_FENCE.exec(rest)
  if (fenced) {
    const [matched, lang, code] = fenced
    if (code.trim()) {
      signature = fence(code.replace(/\s+$/, ''), lang || language || null)
      rest = rest.slice(matched.length)
    }
  } else {
    const indented = LEADING_INDENTED.exec(rest)
    if (indented) {
      const code = dedent(indented[0])
      if (code.trim()) {
        signature = fence(code, language ?? null)
        rest = rest.slice(indented[0].length)
      }
    }
  }

  rest = rest.trim()

  // The rule between signature and docs, rust-analyzer's separator, is removed. The two are
  // separate regions now, and the rule would show as a stray line above the prose.
  rest = rest.replace(/^(?:-{3,}|\*{3,}|_{3,})[ \t]*(?:\n|$)/, '').trim()

  let origin: HoverOrigin | null = null
  const paragraphs = rest.split(/\n{2,}/)
  const last = paragraphs[paragraphs.length - 1]?.trim()
  const provenance = last ? PROVENANCE.exec(last) : null
  if (provenance) {
    origin = {
      prefix: provenance[1].trim(),
      label: provenance[2].trim(),
      target: provenance[3]
    }
    paragraphs.pop()
  }

  return { signature, body: paragraphs.join('\n\n').trim(), origin }
}
