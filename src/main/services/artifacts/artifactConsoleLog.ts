// =============================================================================
// artifactConsoleLog — what the artifact's page said, kept for the agent (WS14-9).
// =============================================================================
// Half of the self-review loop. A screenshot shows an agent that its layout is
// wrong; the console tells it *why* — a 404'd CDN script, a TypeError in the
// first `<script>`, a failed `fetch` the egress policy cancelled.
//
// Capture is wired to Electron's `console-message` on the artifact's webContents
// rather than to CDP `Runtime.consoleAPICalled` (which the card sketched),
// because of a timing fact: PreviewSessionManager attaches the debugger *after*
// `loadURL` resolves. An artifact is a static page whose scripts all run during
// that load, so a CDP subscription would reliably observe nothing at all — the
// exact silence this card exists to remove. `console-message` binds at
// `web-contents-created`, before the first byte is loaded, and Chromium routes
// uncaught exceptions through it as `level: 'error'` alongside console API
// calls, which covers both halves of the card's requirement.
//
// Everything here is bounded. Artifacts are agent-authored pages that can log in
// a `requestAnimationFrame` loop, and this buffer is read into a model's context
// window — so entries, per-entry text, and tracked artifacts all have hard caps,
// and what was dropped is reported rather than hidden.
// =============================================================================

/** Chromium's `console-message` severities, passed through unchanged. */
export type ArtifactConsoleLevel = 'debug' | 'info' | 'warning' | 'error'

export interface ArtifactConsoleEntry {
  level: ArtifactConsoleLevel
  text: string
  /** URL of the log source, when Chromium reports one. */
  source?: string
  line?: number
  at: number
}

export interface ArtifactConsoleSnapshot {
  entries: ArtifactConsoleEntry[]
  /** Entries evicted by the ring buffer since the last clear — never silent. */
  dropped: number
}

/** Ring capacity per artifact. */
export const MAX_CONSOLE_ENTRIES = 200
/** Per-entry text budget. A stringified DOM node can be megabytes on its own. */
export const MAX_CONSOLE_TEXT_CHARS = 500
/** How many artifacts retain a buffer at once, evicted least-recently-written. */
export const MAX_TRACKED_ARTIFACTS = 32

interface Buffer {
  entries: ArtifactConsoleEntry[]
  dropped: number
  touchedAt: number
}

/**
 * Per-artifact console ring buffers.
 *
 * Keyed by artifact id, not by preview-session id: switching versions tears the
 * session down and mounts a fresh one (`ArtifactViewService.open`), and the
 * agent asks about "artifact X", not about whichever session happens to back it.
 */
class ArtifactConsoleLog {
  private readonly buffers = new Map<string, Buffer>()
  private sequence = 0

  record(artifactId: string, entry: Omit<ArtifactConsoleEntry, 'at'> & { at?: number }): void {
    const buffer = this.ensure(artifactId)
    buffer.entries.push({
      level: entry.level,
      text: truncate(entry.text),
      ...(entry.source ? { source: entry.source } : {}),
      ...(typeof entry.line === 'number' && entry.line > 0 ? { line: entry.line } : {}),
      at: entry.at ?? Date.now()
    })
    if (buffer.entries.length > MAX_CONSOLE_ENTRIES) {
      buffer.dropped += buffer.entries.length - MAX_CONSOLE_ENTRIES
      buffer.entries.splice(0, buffer.entries.length - MAX_CONSOLE_ENTRIES)
    }
  }

  read(artifactId: string): ArtifactConsoleSnapshot {
    const buffer = this.buffers.get(artifactId)
    if (!buffer) return { entries: [], dropped: 0 }
    return { entries: [...buffer.entries], dropped: buffer.dropped }
  }

  /** Reset an artifact's buffer — called when a fresh view is mounted for it. */
  clear(artifactId: string): void {
    const buffer = this.buffers.get(artifactId)
    if (!buffer) return
    buffer.entries.length = 0
    buffer.dropped = 0
  }

  /** Drop the buffer entirely. Used by tests; unmounting deliberately does not. */
  forget(artifactId: string): void {
    this.buffers.delete(artifactId)
  }

  private ensure(artifactId: string): Buffer {
    const existing = this.buffers.get(artifactId)
    if (existing) {
      existing.touchedAt = ++this.sequence
      return existing
    }
    const created: Buffer = { entries: [], dropped: 0, touchedAt: ++this.sequence }
    this.buffers.set(artifactId, created)
    this.evictOverflow()
    return created
  }

  /** Least-recently-written wins eviction; a long session must not grow forever. */
  private evictOverflow(): void {
    while (this.buffers.size > MAX_TRACKED_ARTIFACTS) {
      let oldestId: string | null = null
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [id, buffer] of this.buffers) {
        if (buffer.touchedAt < oldestAt) {
          oldestAt = buffer.touchedAt
          oldestId = id
        }
      }
      if (!oldestId) return
      this.buffers.delete(oldestId)
    }
  }
}

function truncate(text: string): string {
  const flat = String(text ?? '')
  return flat.length > MAX_CONSOLE_TEXT_CHARS
    ? `${flat.slice(0, MAX_CONSOLE_TEXT_CHARS)}… (truncated)`
    : flat
}

export const artifactConsoleLog = new ArtifactConsoleLog()

/**
 * Render a snapshot into the compact shape the tool hands the model. Errors and
 * warnings are listed in full ahead of the rest: an agent reviewing its own page
 * cares about what broke, and a chatty `console.log` loop must not push the one
 * TypeError out of the part of the result the model actually reads.
 */
export function summarizeConsole(snapshot: ArtifactConsoleSnapshot): {
  errorCount: number
  warningCount: number
  totalCount: number
  droppedCount: number
  entries: { level: ArtifactConsoleLevel; text: string; source?: string; line?: number }[]
} {
  const strip = (
    e: ArtifactConsoleEntry
  ): { level: ArtifactConsoleLevel; text: string; source?: string; line?: number } => ({
    level: e.level,
    text: e.text,
    ...(e.source ? { source: e.source } : {}),
    ...(typeof e.line === 'number' ? { line: e.line } : {})
  })

  const problems = snapshot.entries.filter((e) => e.level === 'error' || e.level === 'warning')
  const rest = snapshot.entries.filter((e) => e.level !== 'error' && e.level !== 'warning')
  // Keep every problem; backfill with the most recent chatter up to the cap.
  const budget = Math.max(0, MAX_CONSOLE_ENTRIES - problems.length)
  const entries = [...problems, ...rest.slice(-budget)].map(strip)

  return {
    errorCount: problems.filter((e) => e.level === 'error').length,
    warningCount: problems.filter((e) => e.level === 'warning').length,
    totalCount: snapshot.entries.length,
    droppedCount: snapshot.dropped,
    entries
  }
}
