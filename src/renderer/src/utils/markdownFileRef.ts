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
export const FILE_REF_RE =
  /^((?:[a-zA-Z]:[\\/]|\.{1,2}[\\/]|[\\/])?(?:[^\s<>"'`|*?:\\/]+[\\/])+[^\s<>"'`|*?:\\/]+\.(?:ts|tsx|js|jsx|mjs|cjs|vue|json|css|html|htm|md|py|sh|bash|zsh|yaml|yml|toml|rs|go|java|kt|swift|cpp|c|h|rb|php))(?::(\d+))?$/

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

  // Must not be preceded by '%' (e.g. %20 in URL) or '://' (e.g. file:// or https://)
  if (state.pos > 0 && state.src.charCodeAt(state.pos - 1) === 0x25) {
    return false
  }
  const prefix = state.src.slice(Math.max(0, state.pos - 10), state.pos)
  if (prefix.includes('://')) {
    return false
  }

  // Grab the rest of the inline token up to whitespace / punctuation
  const remaining = state.src.slice(state.pos, state.posMax + 1)
  // Find end: stop at whitespace, newline, or special markdown chars (but allow : for line number)
  const endMatch = remaining.match(/^([^\s\n<>()[\]{}"'`*!@#$%^&+=|~]+)/)
  if (!endMatch) return false

  const candidate = endMatch[1]
  const m = FILE_REF_RE.exec(candidate)
  if (!m) return false

  // NOTE: even in silent mode we MUST advance state.pos before returning true.
  // markdown-it's skipToken() (used by parseLinkLabel while scanning [..] link
  // labels) throws "inline rule didn't increment state.pos" if a rule reports a
  // match without consuming input. GPT/Codex emit [label](path) links whose
  // labels contain file paths, so the silent scan hits this rule constantly —
  // returning true without advancing pos crashed renderMarkdown and blanked the
  // entire message bubble.
  if (!silent) {
    const filePath = m[1]
    const lineNum = m[2] ? parseInt(m[2], 10) : undefined

    const token = state.push('file_ref', 'span', 0)
    token.attrSet('class', 'chat-file-ref')
    token.attrSet('data-path', filePath)
    if (lineNum !== undefined) {
      token.attrSet('data-line', String(lineNum))
    }
    token.content = candidate
    token.markup = candidate
  }

  state.pos += candidate.length
  return true
}

/** The markup wrapped around one file reference's label. */
export interface FileRefChip {
  open: string
  close: string
}

export interface FileRefOptions {
  /**
   * Markup for a reference in place of chat's `.chat-file-ref` badge, for a
   * surface that draws its own chip (Familiar's object references). The opening
   * tag must keep `class="chat-file-ref"` and `data-path` / `data-line`, which
   * `useFileRefPreview` reads on click.
   */
  chip?: (path: string, line: string | undefined, env: Record<string, unknown>) => FileRefChip
}

/**
 * Markdown-it plugin that:
 * 1. Adds an inline rule to detect bare file paths in prose.
 * 2. Overrides the `code_inline` renderer so backtick-wrapped paths
 *    (`src/foo.ts:42`) also get the `chat-file-ref` treatment.
 */
export function fileRefPlugin(md: MarkdownIt, opts: FileRefOptions = {}): void {
  const { chip } = opts
  // Allow file:// URLs in markdown-it link validation (blocked by default in browser environments)
  const originalValidateLink = md.validateLink.bind(md)
  md.validateLink = (url: string) => /^file:\/\//i.test(url) || originalValidateLink(url)

  // ── Bare path detection in prose ──────────────────────────────────────────
  md.inline.ruler.before('text', 'file_ref', fileRefInlineRule)

  // Render our custom `file_ref` token as an interactive span
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  md.renderer.rules['file_ref'] = (tokens, idx, _options, env: any) => {
    const token = tokens[idx]
    const content = md.utils.escapeHtml(token.content)

    // Inside a file-ref link the surrounding link_open already emits the badge;
    // emitting a second one here would double-wrap the label. Render plain text.
    if (env?._fileRefLinkDepth > 0) return content

    const path = token.attrGet('data-path') ?? ''
    const line = token.attrGet('data-line')
    if (chip) {
      const { open, close } = chip(path, line ?? undefined, env ?? {})
      return `${open}${content}${close}`
    }
    const lineAttr = line ? ` data-line="${line}"` : ''
    const title = `Open ${md.utils.escapeHtml(path)}${line ? `:${line}` : ''}`
    return `<span class="chat-file-ref" data-path="${md.utils.escapeHtml(path)}"${lineAttr} tabindex="0" role="button" data-tooltip="${title}" aria-description="${title}">${content}</span>`
  }

  // ── Backtick-wrapped code inline override ─────────────────────────────────
  const originalCodeInline = md.renderer.rules['code_inline']

  md.renderer.rules['code_inline'] = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const code = token.content

    const m = FILE_REF_RE.exec(code)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (m && !((env as any)?._fileRefLinkDepth > 0)) {
      const filePath = m[1]
      const lineNum = m[2]
      if (chip) {
        const { open, close } = chip(filePath, lineNum, env ?? {})
        return `${open}${md.utils.escapeHtml(code)}${close}`
      }

      const lineAttr = lineNum ? ` data-line="${lineNum}"` : ''
      const title = `Open ${md.utils.escapeHtml(filePath)}${lineNum ? `:${lineNum}` : ''}`
      return `<code class="chat-file-ref" data-path="${md.utils.escapeHtml(filePath)}"${lineAttr} tabindex="0" role="button" data-tooltip="${title}" aria-description="${title}">${md.utils.escapeHtml(code)}</code>`
    }

    // Not a file ref — delegate to default renderer
    if (originalCodeInline) {
      return originalCodeInline(tokens, idx, options, env, self)
    }
    return self.renderToken(tokens, idx, options)
  }

  // ── Markdown links pointing to local file paths ───────────────────────────
  // GPT/Codex models output file references as [filename](filepath) markdown
  // links. Convert these to .chat-file-ref elements so they get the same
  // interactive badge treatment as bare file paths and backtick-wrapped paths.
  //
  // For links we use a broad check: no URL protocol + recognized file extension.
  // FILE_REF_RE is too strict here (requires separators, rejects fragments, etc.)
  // — the user already expressed "this is a link to X" so we just need to
  // distinguish local files from URLs/anchors.
  const LINK_FILE_EXT_RE =
    /\.(?:ts|tsx|js|jsx|mjs|cjs|vue|json|css|html|htm|md|py|sh|bash|zsh|yaml|yml|toml|rs|go|java|kt|swift|cpp|c|h|rb|php)(?:[:#].*)?$/
  const PROTOCOL_RE = /^[a-z][a-z0-9+.-]*:/i
  /** One file name, no directory, not a `www.` host (linkify's fuzzy-link input). */
  const BARE_FILE_NAME_RE = new RegExp(`^(?!www\\.)[\\w.-]+${LINK_FILE_EXT_RE.source}`)

  const originalLinkOpen = md.renderer.rules['link_open']
  const originalLinkClose = md.renderer.rules['link_close']

  md.renderer.rules['link_open'] = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const rawHref = token.attrGet('href') ?? ''

    // Detect file:// URI or local file links (including Windows paths like C:/...)
    let href = rawHref
    let isFileScheme = false

    // linkify reads a bare file name whose extension is also a country domain
    // (AGENTS.md, setup.sh, main.py) as a web address and prepends http://. When
    // the text had no scheme and names a known file type, it is a file.
    if (token.markup === 'linkify' && token.info === 'auto') {
      const label = tokens[idx + 1]?.content ?? ''
      if (rawHref === `http://${label}` && BARE_FILE_NAME_RE.test(label)) href = label
    }
    if (/^file:\/\//i.test(href)) {
      isFileScheme = true
      // Strip only the scheme and `//`: the third slash of `file:///home/x` is
      // the POSIX root, and dropping it made the path relative on Linux/macOS.
      const rest = href.replace(/^file:\/\//i, '')
      try {
        href = decodeURIComponent(rest)
      } catch {
        href = rest
      }
      // Strip leading slash before Windows drive letter if present (e.g. /C:/path -> C:/path)
      href = href.replace(/^\/([a-zA-Z]:)/, '$1')
      // `file://host/share/x` names a UNC path; `file://C:/x` is a drive path.
      if (!href.startsWith('/') && !/^[a-zA-Z]:/.test(href)) href = `//${href}`
    } else {
      // markdown-it percent-encodes every href: a space becomes %20 (so the
      // path never exists on disk) and a backslash %5C (so `C:\x` fails the
      // drive check and renders as a web link). Decode before any check; web
      // links still render from the token's own, encoded href.
      try {
        href = decodeURIComponent(href)
      } catch {
        // Malformed escape: keep it as written.
      }
    }

    const isWindowsDrive = /^[a-zA-Z]:[\\/]/.test(href)

    // Skip external URLs, anchor links, empty hrefs. A bare file name with a
    // line suffix (`AGENTS.md:10`) matches PROTOCOL_RE, since dots are legal in
    // a scheme, so a known file name is not treated as one.
    if (
      !isFileScheme &&
      !isWindowsDrive &&
      (!href || href.startsWith('#') || (PROTOCOL_RE.test(href) && !BARE_FILE_NAME_RE.test(href)))
    ) {
      if (originalLinkOpen) return originalLinkOpen(tokens, idx, options, env, self)
      return self.renderToken(tokens, idx, options)
    }

    if (LINK_FILE_EXT_RE.test(href)) {
      // Strip fragment/line suffixes to get the clean file path (only match :line at end, not Windows drive letter)
      const cleaned = href.replace(/:(\d+)$|#.*$/, '')
      // Extract line number from :N or #LN suffix
      const lineMatch = href.match(/:(\d+)$|#L?(\d+)$/i)
      const lineNum = lineMatch ? (lineMatch[1] ?? lineMatch[2]) : undefined
      const lineAttr = lineNum ? ` data-line="${lineNum}"` : ''
      const title = `Open ${md.utils.escapeHtml(cleaned)}${lineNum ? `:${lineNum}` : ''}`
      const custom = chip?.(cleaned, lineNum, env)
      token.meta = { ...(token.meta || {}), isFileRef: true, close: custom?.close }
      // Mark that we're inside a file-ref link so the inner file_ref / code_inline
      // renderers don't emit a second nested badge for the label content.
      env._fileRefLinkDepth = (env._fileRefLinkDepth ?? 0) + 1
      if (custom) return custom.open
      return `<span class="chat-file-ref" data-path="${md.utils.escapeHtml(cleaned)}"${lineAttr} tabindex="0" role="button" data-tooltip="${title}" aria-description="${title}">`
    }

    if (originalLinkOpen) return originalLinkOpen(tokens, idx, options, env, self)
    return self.renderToken(tokens, idx, options)
  }

  md.renderer.rules['link_close'] = (tokens, idx, options, env, self) => {
    // Walk backwards to find the matching link_open
    let openIdx = idx - 1
    let depth = 1
    while (openIdx >= 0 && depth > 0) {
      if (tokens[openIdx].type === 'link_close') depth++
      if (tokens[openIdx].type === 'link_open') depth--
      if (depth > 0) openIdx--
    }
    // Read the marker off the token itself, not a doc-level index set: markdown-it
    // parses each block with its own token array whose indices restart at 0, so
    // indices collide across blocks and a web link could close with </span>.
    const openMeta = tokens[openIdx]?.meta as { isFileRef?: boolean; close?: string } | undefined
    if (openIdx >= 0 && openMeta?.isFileRef) {
      env._fileRefLinkDepth = Math.max(0, (env._fileRefLinkDepth ?? 1) - 1)
      return openMeta.close ?? '</span>'
    }
    if (originalLinkClose) return originalLinkClose(tokens, idx, options, env, self)
    return self.renderToken(tokens, idx, options)
  }
}
