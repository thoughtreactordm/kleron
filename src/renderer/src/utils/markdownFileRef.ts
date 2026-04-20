import type MarkdownIt from 'markdown-it'

/**
 * File-reference detection regex.
 *
 * Matches patterns like:
 *   src/renderer/src/composables/useEditorPanel.ts
 *   src/foo.ts:42
 *   /absolute/path/to/file.py:100
 *
 * Requirements:
 *  - Must contain at least one path separator (/ or \)
 *  - Must end with a known file extension
 *  - Optionally followed by :N (line number)
 *
 * Intentionally conservative to avoid false positives on URLs or
 * other colon-containing strings.
 */
const FILE_REF_RE =
  /^((?:[a-zA-Z]:[\\/]|\.{1,2}[\\/]|[\\/])?(?:[^\s<>"'`|*?:\\]+[\\/])+[^\s<>"'`|*?:\\]+\.(?:ts|tsx|js|jsx|mjs|cjs|vue|json|css|html|htm|md|py|sh|bash|zsh|yaml|yml|toml|rs|go|java|kt|swift|cpp|c|h|rb|php))(?::(\d+))?$/

/**
 * Matches a bare file reference (no surrounding backticks) inside inline
 * text. Inline rules run before emphasis/link rules so we get first pick.
 *
 * We only match when the token looks like a real path (has a separator and
 * a recognised extension) to keep false positives low.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fileRefInlineRule = (state: any, silent: boolean): boolean => {
  // Only trigger at the start of a potential path character
  const ch = state.src.charCodeAt(state.pos)
  // Must start with alphanum, dot, slash, or backslash
  if (
    !(
      (ch >= 0x61 && ch <= 0x7a) || // a-z
      (ch >= 0x41 && ch <= 0x5a) || // A-Z
      (ch >= 0x30 && ch <= 0x39) || // 0-9
      ch === 0x2e || // .
      ch === 0x2f || // /
      ch === 0x5c || // \
      ch === 0x5f // _
    )
  )
    return false

  // Grab the rest of the inline token up to whitespace / punctuation
  const remaining = state.src.slice(state.pos, state.posMax + 1)
  // Find end: stop at whitespace, newline, or special markdown chars (but allow : for line number)
  const endMatch = remaining.match(/^([^\s\n<>()[\]{}"'`*!@#$%^&+=|~]+)/)
  if (!endMatch) return false

  const candidate = endMatch[1]
  const m = FILE_REF_RE.exec(candidate)
  if (!m) return false

  if (silent) return true

  const filePath = m[1]
  const lineNum = m[3] ? parseInt(m[3], 10) : undefined

  const token = state.push('file_ref', 'span', 0)
  token.attrSet('class', 'chat-file-ref')
  token.attrSet('data-path', filePath)
  if (lineNum !== undefined) {
    token.attrSet('data-line', String(lineNum))
  }
  token.content = candidate
  token.markup = candidate

  state.pos += candidate.length
  return true
}

/**
 * Markdown-it plugin that:
 * 1. Adds an inline rule to detect bare file paths in prose.
 * 2. Overrides the `code_inline` renderer so backtick-wrapped paths
 *    (`src/foo.ts:42`) also get the `chat-file-ref` treatment.
 */
export function fileRefPlugin(md: MarkdownIt): void {
  // ── Bare path detection in prose ──────────────────────────────────────────
  md.inline.ruler.before('backticks', 'file_ref', fileRefInlineRule)

  // Render our custom `file_ref` token as an interactive span
  md.renderer.rules['file_ref'] = (tokens, idx) => {
    const token = tokens[idx]
    const path = token.attrGet('data-path') ?? ''
    const line = token.attrGet('data-line')
    const content = md.utils.escapeHtml(token.content)

    const lineAttr = line ? ` data-line="${line}"` : ''
    return `<span class="chat-file-ref" data-path="${md.utils.escapeHtml(path)}"${lineAttr} tabindex="0" role="button" title="Open ${md.utils.escapeHtml(path)}${line ? `:${line}` : ''}">${content}</span>`
  }

  // ── Backtick-wrapped code inline override ─────────────────────────────────
  const originalCodeInline = md.renderer.rules['code_inline']

  md.renderer.rules['code_inline'] = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const code = token.content

    const m = FILE_REF_RE.exec(code)
    if (m) {
      const filePath = m[1]
      const lineNum = m[3]

      const lineAttr = lineNum ? ` data-line="${lineNum}"` : ''
      const title = `Open ${md.utils.escapeHtml(filePath)}${lineNum ? `:${lineNum}` : ''}`
      return `<code class="chat-file-ref" data-path="${md.utils.escapeHtml(filePath)}"${lineAttr} tabindex="0" role="button" title="${title}">${md.utils.escapeHtml(code)}</code>`
    }

    // Not a file ref — delegate to default renderer
    if (originalCodeInline) {
      return originalCodeInline(tokens, idx, options, env, self)
    }
    return self.renderToken(tokens, idx, options)
  }
}
