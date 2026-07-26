// =============================================================================
// Artifact SVG sanitization (WS14-6).
// =============================================================================
// `svg` and `mermaid` artifacts render *inside the renderer* — same document as
// the app — rather than in the isolated WebContentsView the `html` type gets.
// There is no sandbox to fall back on here, so the markup is sanitized before
// it is ever inserted, and every inline path (raw SVG source, mermaid's
// generated SVG) goes through this one function.
//
// DOMPurify's SVG profile is the allowlist. On top of it we forbid:
//   - `script` — the obvious one; SVG carries a real script element.
//   - `foreignObject` — smuggles a full HTML subtree into an SVG document and
//     is the classic mXSS re-parse vector. (DOMPurify's profile already drops
//     it; naming it here keeps the intent explicit rather than load-bearing on
//     a dependency's internal list.)
//   - `on*` handlers — not in the profile's attribute allowlist either, listed
//     for the same reason.
//
// Remote references (`@import`, `<image href="https://…">`) are dead on arrival
// regardless: the renderer's CSP is `default-src 'self'`.
// =============================================================================

import DOMPurify from 'dompurify'

/** Redundant with DOMPurify's SVG profile — kept explicit, see header. */
const FORBID_TAGS = ['script', 'foreignobject', 'iframe', 'object', 'embed']
const FORBID_ATTR = ['onload', 'onerror', 'onclick', 'onmouseover', 'onbegin', 'onend', 'onrepeat']

/** XML prolog / doctype — meaningless to an HTML fragment parser, and noise. */
const PROLOG = /^\s*(?:<\?xml[\s\S]*?\?>|<!DOCTYPE[^>]*>)\s*/gi

export interface SanitizedSvg {
  /** Sanitized markup, safe to `v-html`. Empty when nothing survived. */
  markup: string
  /**
   * How many *executable* things were stripped. Surfaced in the panel: an SVG
   * that silently loses part of itself is otherwise a mystery, and a visible
   * count is how the "scripts are stripped" guarantee gets checked by eye.
   */
  removed: number
}

/**
 * DOMPurify's `removed` log counts everything it dropped — the parser's `body`
 * wrapper, comments, an editor's `sodipodi:*` attributes. Reporting those as
 * "unsafe" would fire the panel's notice on every second hand-drawn SVG, so the
 * count is narrowed to what actually could have executed.
 */
function isDangerous(entry: (typeof DOMPurify.removed)[number]): boolean {
  if ('attribute' in entry) {
    const attr = entry.attribute
    if (!attr) return false
    return /^on/i.test(attr.name) || /javascript:/i.test(attr.value)
  }
  return FORBID_TAGS.includes((entry.element?.nodeName ?? '').toLowerCase())
}

export function sanitizeArtifactSvg(source: string): SanitizedSvg {
  const markup = DOMPurify.sanitize(source.replace(PROLOG, ''), {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS,
    FORBID_ATTR
  })

  // `removed` is reset on every `sanitize()` call, so it describes this run.
  return { markup, removed: DOMPurify.removed.filter(isDangerous).length }
}
