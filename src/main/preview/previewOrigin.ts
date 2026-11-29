// ---------------------------------------------------------------------------
// Preview navigation origin gate (WS18-2).
// ---------------------------------------------------------------------------
//
// The preview is a real Chromium view pointed at the user's dev server. An
// agent may only navigate it *within that origin* — never off to an arbitrary
// external site where it could act with the user's browser. Enforcement lives
// here, in main, once: the navigate tool takes a PATH, resolves it against the
// session's current URL, and rejects anything that lands on a different origin.
//
// This module is deliberately electron-free (pure URL logic) so it can be unit
// tested without an Electron stub — see previewOrigin.test.ts.

export type PreviewNavResolution =
  | { ok: true; url: string; origin: string }
  | { ok: false; error: string }

/**
 * Resolve an agent-requested navigation target against the session's current
 * URL, enforcing the same-origin boundary.
 *
 * @param currentUrl the session's current absolute URL (its origin anchor)
 * @param path       agent-supplied path or URL (relative or absolute)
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
