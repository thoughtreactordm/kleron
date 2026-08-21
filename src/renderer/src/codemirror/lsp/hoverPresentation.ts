// =============================================================================
// Hover presentation — giving a server's markdown a shape
// =============================================================================
// Every language server answers `textDocument/hover` with one markdown blob,
// but they all build it the same way, because the LSP examples do:
//
//     <a code block holding the signature>
//     <prose documentation>
//     <sometimes, a trailing link to where it is defined>
//
// rust-analyzer, tsserver, gopls and Godot all produce that shape. Rendering it
// as one undifferentiated markdown dump is why a hover reads as a wall — the
// signature is the thing the eye wants first and it is styled like body text.
//
// So this splits the blob back into its three parts, which lets the tooltip
// give each one its own treatment: the signature as a highlighted code block,
// the prose as prose, the origin link as a quiet footer.
//
// Two normalisations earn their keep here:
//
//   - **An untagged code block gets the document's language.** Servers are
//     inconsistent: rust-analyzer fences with ```rust, while Godot indents the
//     signature with a tab (a markdown indented code block, which by definition
//     carries no language). Tagging an untagged block with the language of the
//     file being hovered is what every editor does, and it is the difference
//     between a grey signature and a coloured one.
//   - **The footer is separated rather than styled in place.** "Defined in
//     res://…" is provenance, not documentation, and it is the longest line in
//     most Godot hovers.
//
// Pure string work — no DOM, no CodeMirror — so it unit-tests directly.
// =============================================================================

/**
 * Where a symbol comes from, taken apart rather than left as markdown.
 *
 * It has to be taken apart because markdown-it refuses to linkify a `file:`
 * URL — its default `validateLink` blocks that protocol alongside `javascript:`
 * and `data:` — so Godot's "Defined in [res://…](file:///…)" renders as its own
 * raw source. Splitting it lets the tooltip show the readable `res://` label
 * and wire the click to the editor's own opener instead of to a dead href.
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
  /** Documentation prose, with the signature and origin removed. */
  body: string
  /** A trailing provenance link, taken apart; null when there was none. */
  origin: HoverOrigin | null
}

/** A leading fenced block: ```lang\n…\n``` */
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

/** Strip one level of code-block indentation from every line. */
function dedent(block: string): string {
  return block
    .split('\n')
    .map((line) => line.replace(/^(?:\t| {4})/, ''))
    .join('\n')
    .replace(/\s+$/, '')
}

/**
 * Re-emit `code` as a fenced block, tagged with `lang` when there is one.
 *
 * The fence outgrows its content when it has to. Only a *line-initial* backtick
 * run can close a fence — inline backticks (Godot quotes engine identifiers
 * that way in some `detail` strings) are harmless and need no widening.
 */
function fence(code: string, lang: string | null): string {
  const longestRun = [...code.matchAll(/^`+/gm)].reduce((max, m) => Math.max(max, m[0].length), 0)
  const ticks = '`'.repeat(Math.max(3, longestRun + 1))
  return `${ticks}${lang ?? ''}\n${code}\n${ticks}`
}

/**
 * Split a server's hover markdown into signature, prose and provenance.
 *
 * `language` is the document's own language id, used only to tag a code block
 * the server left untagged — an explicit tag from the server always wins, since
 * it may legitimately differ (a Vue hover quoting TypeScript).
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

  // A horizontal rule between signature and docs is rust-analyzer's separator.
  // It was a divider between two things that are now separate regions, so it
  // would render as a stray line above the prose.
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
