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

import type MarkdownIt from 'markdown-it'
import { WIKILINK_PATTERN } from '@shared/wiki'
import type { WikiNodeKind } from '@shared/wiki'
import type { OpenIntent } from './auxOpen'

/** Styling state for a wikilink span at render time. */
export type WikilinkStyle = WikiNodeKind | 'broken' | 'unknown'

/** Synchronous render-time resolver: target → styling state. */
export type WikilinkResolver = (target: string) => WikilinkStyle

/** What `MarkdownViewer` reports with a wikilink click. */
export interface WikilinkClickMeta {
  heading?: string
  /** Ctrl/Cmd held: open in a new tab. */
  ctrlKey: boolean
  /** Set for a middle-click (Q5): reuse a panel, or open a new one with Shift. */
  aux?: OpenIntent
}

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
