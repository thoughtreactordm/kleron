import { foldPathCase } from '@shared/platform'
import path from 'path'
import { fileURLToPath } from 'url'

/** Chromium's code for a navigation that was cancelled, not one that failed. */
const ERR_ABORTED = -3

/**
 * Sends a failed main-frame load back to the app. A production window that navigates to a missing
 * file URL (a route left in the URL, then Ctrl+R) shows a blank error page; reloading `index.html`
 * recovers it. A failure of `index.html` itself is left alone so this cannot loop.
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
  const norm = (p: string): string => foldPathCase(path.resolve(p))
  return norm(a) === norm(b)
}
