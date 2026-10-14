// previewAgentState.ts — which session the agent tools act on, and the honest
// error when it can't be used (WS18-7, spec D7 / B5 / B8). Electron-free so it
// is unit-testable; kleron-tools/preview.ts feeds it the manager's list.

import type { PreviewSession, PreviewStatus } from '../../shared/preview/preview'

/** Lower is better: a usable session first, then the ones start() can revive. */
const STATUS_RANK: Record<PreviewStatus, number> = {
  ready: 0,
  starting: 1,
  sleeping: 2,
  crashed: 3,
  idle: 4,
  stopped: 5
}

/**
 * The one session every agent tool targets: dev-server sessions in the target
 * root (all of them when no folder is open), preferring ready > starting >
 * sleeping, then the most recently active. Replaces the old disagreeing
 * first-ready / first-non-crashed lookups.
 */
export function pickTargetSession(
  sessions: readonly PreviewSession[],
  root: string | null
): PreviewSession | null {
  const candidates = sessions.filter(
    (s) => s.kind === 'dev-server' && (root === null || s.projectRoot === root)
  )
  candidates.sort(
    (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.lastActiveAt - a.lastActiveAt
  )
  return candidates[0] ?? null
}

/** Last lines of the dev-server output, for a crash report. */
function outputTail(log: string | null, max = 600): string {
  if (!log) return ''
  const trimmed = log.trim()
  return trimmed.length > max ? `…${trimmed.slice(-max)}` : trimmed
}

/**
 * Why `session` can't serve a tool that needs a live page, with the next
 * action, or null when it is `ready`. Distinguishes not started, starting,
 * sleeping and crashed; hidden/zero-size is `PREVIEW_HIDDEN_ERROR`.
 */
export function previewUnavailableError(
  session: PreviewSession | null,
  failureMessage?: string | null
): string | null {
  if (!session) {
    return 'No preview is running for the active folder. Start it with kleron_preview_start.'
  }
  switch (session.status) {
    case 'ready':
      return null
    case 'starting':
      return (
        'The preview is still starting: the dev server has not printed its URL yet. Call ' +
        'kleron_preview_start, which waits until it is ready, or poll kleron_preview_status.'
      )
    case 'sleeping':
      return 'The preview is asleep to make room for another one. Call kleron_preview_start to wake it.'
    case 'crashed': {
      const why = failureMessage ?? 'The dev server stopped or the page failed to load.'
      const tail = outputTail(session.lastErrorLog)
      return (
        `The preview crashed. ${why} Fix the cause, then call kleron_preview_start to restart it.` +
        (tail ? `\nLast dev-server output:\n${tail}` : '')
      )
    }
    case 'idle':
    case 'stopped':
      return 'The preview is stopped. Start it with kleron_preview_start.'
  }
}

/** The view never reported a visible, non-zero rectangle after a reveal. */
export const PREVIEW_HIDDEN_ERROR =
  'The Preview panel is hidden or has no size, so the page cannot paint. Kleron asked it to show ' +
  'itself, but it did not appear in time; it may be popped out into its own window or collapsed. ' +
  'Ask the user to show the Preview panel in the main window, then retry.'
