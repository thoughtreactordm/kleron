import path from 'path'
import { fileURLToPath } from 'url'

/** Chromium's code for a navigation that was cancelled, not one that failed. */
const ERR_ABORTED = -3

/**
 * Whether a failed main-frame load should send the window back to the app.
 *
 * A production window is loaded from `index.html` on disk. If it ever navigates
 * to another `file:` URL that doesn't exist (e.g. a route left in the URL, then
 * Ctrl+R), Chromium shows a blank error page and nothing brings the app back.
 * Reloading `index.html` recovers it. A failure of `index.html` itself is left
 * alone, so this can never loop.
 */
export function shouldReloadAppAfterFailedLoad(
  url: string,
  errorCode: number,
  isMainFrame: boolean,
  indexPath: string
): boolean {
  if (!isMainFrame || errorCode === ERR_ABORTED || !url.startsWith('file:')) return false
  try {
    return !samePath(fileURLToPath(url), indexPath)
  } catch {
    // Not a parseable file URL; still a dead end for the window.
    return true
  }
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string): string => {
    const resolved = path.resolve(p)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  return norm(a) === norm(b)
}
