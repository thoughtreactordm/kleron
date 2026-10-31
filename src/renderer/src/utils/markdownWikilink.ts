// ---------------------------------------------------------------------------
// markdown-it wikilink plugin (B2)
// ---------------------------------------------------------------------------
// Renders Obsidian-style `[[target]]` / `[[target#heading]]` / `[[target|alias]]`
// links as interactive spans carrying data attributes the read view delegates
// click handling off of. Resolution for STYLING (resolved-wiki / resolved-card /
// broken) is synchronous and pure: a markdown-it renderer rule must not await,
// so the resolver is threaded through markdown-it's `env` (mirroring how
// `markdownFileRef.ts` carries link-depth state). For AUTHORITATIVE navigation
// (which needs the on-disk path + collision handling) the view calls
// `window.api.wikiResolveLink(target)` at click time — never here.
//
// The wikilink syntax is NEVER re-derived locally: the regex source lives in
// `@shared/wiki` and is the single source of truth shared with the watcher and
// MCP tools.
// ---------------------------------------------------------------------------

import MarkdownIt from 'markdown-it'
import { fromHighlighter } from '@shikijs/markdown-it'
import taskLists from 'markdown-it-task-lists'
import { WIKILINK_PATTERN } from '@shared/wiki'
import type { WikiNodeKind } from '@shared/wiki'
import { getHighlighter, currentTheme, MARKDOWN_HIGHLIGHT_OPTIONS } from './shiki'

/** Styling state for a wikilink span at render time. */
export type WikilinkStyle = WikiNodeKind | 'broken' | 'unknown'

/** Synchronous render-time resolver: target → styling state. */
export type WikilinkResolver = (target: string) => WikilinkStyle

/** The markdown-it `env` shape this plugin reads. */
export interface WikilinkEnv {
  /**
   * Best-effort synchronous styling resolver. Omit (or return `'unknown'`)
   * before the index mirror is ready — the span renders neutral and the view
   * re-renders once resolution becomes available.
   */
  wikiResolve?: WikilinkResolver
  // markdownFileRef.ts shares the same env object; keep its keys intact.
  [key: string]: unknown
}

/** CSS class applied to every wikilink span (base hook for typography). */
export const WIKILINK_CLASS = 'wiki-link'

/** Per-state modifier classes layered onto {@link WIKILINK_CLASS}. */
export const WIKILINK_STATE_CLASS: Record<WikilinkStyle, string> = {
  wiki: 'wiki-link--wiki',
  card: 'wiki-link--card',
  broken: 'wiki-link--broken',
  unknown: 'wiki-link--unknown'
}

// Anchored copy of the shared pattern for matching at the current inline cursor.
const WIKILINK_AT = new RegExp('^' + WIKILINK_PATTERN)

export interface ParsedWikilink {
  target: string
  heading?: string
  alias?: string
  raw: string
}

/**
 * Parse a single `[[...]]` occurrence anchored at the start of `src`.
 * Pure + side-effect free; exported for unit tests.
 */
export function parseWikilinkAt(src: string): ParsedWikilink | null {
  const m = WIKILINK_AT.exec(src)
  if (!m) return null
  const target = (m[1] ?? '').trim()
  if (!target) return null
  return {
    target,
    ...(m[2] ? { heading: m[2].trim() } : {}),
    ...(m[3] ? { alias: m[3].trim() } : {}),
    raw: m[0]
  }
}

/** Visible label for a wikilink (alias wins, else target + optional `#heading`). */
export function labelFor(link: ParsedWikilink): string {
  if (link.alias) return link.alias
  return link.heading ? `${link.target} › ${link.heading}` : link.target
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wikilinkInlineRule = (state: any, silent: boolean): boolean => {
  // Fast bail: must start with `[[`.
  if (state.src.charCodeAt(state.pos) !== 0x5b /* [ */) return false
  if (state.src.charCodeAt(state.pos + 1) !== 0x5b) return false

  const link = parseWikilinkAt(state.src.slice(state.pos))
  if (!link) return false

  // Even in silent mode we MUST advance state.pos before returning true, or
  // markdown-it's skipToken (parseLinkLabel) throws "inline rule didn't
  // increment state.pos". See markdownFileRef.ts for the same hazard.
  if (!silent) {
    const token = state.push('wikilink', 'span', 0)
    token.content = link.raw
    token.meta = link
  }

  state.pos += link.raw.length
  return true
}

/**
 * markdown-it plugin: tokenize `[[...]]` and render each as an interactive
 * `<span>` with `data-wikilink-*` attributes + a resolution-aware class.
 */
export function wikilinkPlugin(md: MarkdownIt): void {
  md.inline.ruler.before('text', 'wikilink', wikilinkInlineRule)

  md.renderer.rules['wikilink'] = (tokens, idx, _options, env: WikilinkEnv) => {
    const link = tokens[idx].meta as ParsedWikilink
    const resolve = env?.wikiResolve
    const style: WikilinkStyle = resolve ? resolve(link.target) : 'unknown'

    const label = md.utils.escapeHtml(labelFor(link))
    const targetAttr = md.utils.escapeHtml(link.target)
    const headingAttr = link.heading ? md.utils.escapeHtml(link.heading) : ''
    const cls = `${WIKILINK_CLASS} ${WIKILINK_STATE_CLASS[style]}`

    const title =
      style === 'broken'
        ? `Create "${targetAttr}"`
        : style === 'unknown'
          ? `Open ${targetAttr}`
          : `Open ${targetAttr}`

    return (
      `<span class="${cls}" data-wikilink-target="${targetAttr}"` +
      (headingAttr ? ` data-wikilink-heading="${headingAttr}"` : '') +
      ` data-wikilink-kind="${style}" tabindex="0" role="button" data-tooltip="${title}"` +
      ` aria-description="${title}">` +
      `${label}</span>`
    )
  }
}

// ---------------------------------------------------------------------------
// Obsidian callouts: `> [!note] Title` blockquotes → styled callout blocks.
// ---------------------------------------------------------------------------
// markdown-it-container isn't a dependency, and callouts ride on blockquote
// syntax anyway, so we post-process the rendered HTML: a leading
// `[!type] optional title` inside a <blockquote> becomes a <div class="wiki-callout">.
// The `[!type] title` marker opens the first <p>; markdown-it joins the title
// line and any following body lines into that one paragraph (soft `\n` breaks).
// We capture the whole paragraph, peel the marker + title off the first line,
// and keep the remaining body text inside the callout.
const CALLOUT_RE = /<blockquote>\s*<p>\[!([a-zA-Z-]+)\]([+-]?)[ \t]*([\s\S]*?)<\/p>/

function transformCallouts(html: string): string {
  let out = html
  let guard = 0
  while (CALLOUT_RE.test(out) && guard++ < 200) {
    out = out.replace(CALLOUT_RE, (_full, rawType: string, _fold: string, body: string) => {
      const type = rawType.toLowerCase()
      const nl = body.indexOf('\n')
      const title = (nl === -1 ? body : body.slice(0, nl)).trim()
      const rest = nl === -1 ? '' : body.slice(nl + 1).trim()
      const heading = title ? `<p class="wiki-callout__title">${title}</p>` : ''
      const lead = rest ? `<p>${rest}</p>` : ''
      // Re-open the blockquote as a div; the matching </blockquote> is swapped
      // by the close pass below. We tag the open div so the close pass can find it.
      return `<div class="wiki-callout wiki-callout--${type}" data-callout="${type}">${heading}<div class="wiki-callout__body">${lead}`
    })
    // Close the nearest blockquote that followed an opened callout div. Because
    // callouts don't nest in practice, a single forward replacement is enough.
    out = out.replace('</blockquote>', '</div></div>')
  }
  return out
}

// ---------------------------------------------------------------------------
// Wiki markdown instance — mirrors utils/markdown.ts (shiki + task lists) but
// layers the wikilink plugin and keeps a separate instance so the chat-oriented
// file-ref plugin doesn't bleed into wiki docs and vice versa.
// ---------------------------------------------------------------------------

const wikiMd = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: false,
  breaks: false
})
  .use(taskLists, { enabled: false, label: false })
  .use(wikilinkPlugin)

let shikiApplied = false

/**
 * (Re)apply the current Shiki theme to the wiki markdown instance. Safe to call
 * repeatedly (e.g. on theme change). The highlighter is a shared singleton, so
 * this never double-loads grammars.
 */
export async function syncWikiMarkdownTheme(): Promise<void> {
  const highlighter = await getHighlighter()
  wikiMd.use(
    fromHighlighter(highlighter, { theme: currentTheme.value, ...MARKDOWN_HIGHLIGHT_OPTIONS })
  )
  shikiApplied = true
}

/**
 * Render wiki markdown to HTML with the supplied synchronous styling resolver.
 * Falls back to escaped plaintext on parse failure (never blanks the view).
 */
export function renderWikiMarkdown(text: string, resolve?: WikilinkResolver): string {
  try {
    const env: WikilinkEnv = { wikiResolve: resolve }
    return transformCallouts(wikiMd.render(text, env))
  } catch (err) {
    console.error('[renderWikiMarkdown] render failed, falling back to plaintext:', err)
    const escaped = wikiMd.utils.escapeHtml(text)
    return `<p style="white-space: pre-wrap">${escaped}</p>`
  }
}

/** True once Shiki highlighting has been wired into the wiki instance. */
export function isWikiMarkdownHighlighted(): boolean {
  return shikiApplied
}
