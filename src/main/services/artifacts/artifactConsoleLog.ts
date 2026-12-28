// Console capture uses Electron's console-message on the artifact's webContents, not CDP
// Runtime.consoleAPICalled: PreviewSessionManager attaches the debugger after loadURL, so CDP
// would miss scripts running during load. Buffers are capped: their text goes into a model's
// context.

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
 * Per-artifact console ring buffers, keyed by artifact id rather than preview session id:
 * switching versions mounts a fresh session, and the agent asks about artifact X, not whichever
 * session backs it.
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
 * Renders a snapshot for the model. Errors and warnings come first, in full, so a chatty
 * console.log loop cannot push a TypeError out of the part of the result the model reads.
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
