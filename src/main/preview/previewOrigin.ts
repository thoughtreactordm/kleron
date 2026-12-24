// Origin gate for agent navigation in the preview. The agent may only move within the dev server's
// origin, never to an external site where it could act with the user's browser. The navigate tool
// takes a path and rejects any result on a different origin.

export type PreviewNavResolution =
  { ok: true; url: string; origin: string } | { ok: false; error: string }

/**
 * Resolves an agent-requested navigation target against the session's current URL and enforces the
 * same-origin boundary. `currentUrl` is the session's absolute URL and anchors the origin; `path`
 * may be relative or absolute.
 */
export function resolvePreviewNavigation(
  currentUrl: string | null | undefined,
  path: string
): PreviewNavResolution {
  if (!currentUrl) {
    return {
      ok: false,
      error:
        'The preview has no current URL to navigate from — start it with kleron_preview_start first.'
    }
  }

  let base: URL
  try {
    base = new URL(currentUrl)
  } catch {
    // surfaced: returned to the caller as ok:false with an error message
    return { ok: false, error: `The preview's current URL is not a valid URL: ${currentUrl}` }
  }

  const trimmed = (path ?? '').trim()
  if (!trimmed) {
    return { ok: false, error: 'A navigation path is required (e.g. "/" or "/settings").' }
  }

  let target: URL
  try {
    // A bare path resolves against the base; an absolute URL is taken as-is and
    // then origin-checked below (so an off-origin absolute URL is rejected, not
    // silently reinterpreted).
    target = new URL(trimmed, base)
  } catch {
    // surfaced: returned to the caller as ok:false with an error message
    return { ok: false, error: `Invalid navigation path: ${trimmed}` }
  }

  if (target.origin !== base.origin) {
    return {
      ok: false,
      error:
        `Refused: the preview can only be navigated within its dev-server origin ` +
        `(${base.origin}). Requested origin was ${target.origin}. Use a path relative ` +
        `to the running app, not an external URL.`
    }
  }

  return { ok: true, url: target.toString(), origin: base.origin }
}
