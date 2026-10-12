// =============================================================================
// Phase X — Preview Mode — Preview URL Detector
// =============================================================================
// Stateful parser over PTY stdout chunks. Emits one http(s)://localhost (or
// 127.0.0.1 / 0.0.0.0 / [::1]) URL and then stops scanning. Designed to be
// reusable across Vite, Next, Nuxt, Astro, Remix, SvelteKit and any other dev
// server that prints "Local: http://localhost:5173/" or a close variant.
//
// The detector prefers the framework's own "Local:" / "ready" line over the
// first localhost URL in the output (WS18-12 G5): a URL on such a line wins at
// once, any other match is held for SETTLE_MS in case a better one follows.
// The same settle lets a URL cut off at a chunk edge finish arriving.
//
// It also spots a port conflict ("EADDRINUSE", "Port 3000 is already in use")
// before any URL appears, so the manager can fail with an actionable message
// instead of the generic "exited" / "no URL" one (G4).
//
// The detector is still regex, not a per-framework parser. When it misses
// (containerized dev servers, tunnel URLs, exotic bind addresses), the
// fallback in PreviewSessionManager surfaces "URL not detected" with the log
// tail, and the panel offers a manual URL instead of spinning forever.
//
// Reference: WS-A — Preview Session Layer §Deliverables (previewUrlDetector.ts)
// and §Risks ("URL detection is lazy-regex, not framework-aware").
// =============================================================================

/**
 * Match an http or https URL pointing at localhost / 127.0.0.1 / 0.0.0.0 /
 * [::1], with an optional port and an optional path. The detector deliberately
 * does NOT bind on a non-localhost address: those may belong to an unrelated
 * tool sharing the PTY, and the user can enter one as a manual URL instead.
 */
// The path char class excludes control chars (intentional), so the
// no-control-regex rule is disabled inline on the pattern below.
const LOCALHOST_URL_REGEX =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?(?:\/[^\s'"`<>\u0000-\u001f]*)?/gi // eslint-disable-line no-control-regex

/** A line printed by the framework to announce its own address. */
const PREFERRED_LINE_REGEX = /\b(?:local|ready)\b/i

/**
 * Terminal control sequences to strip before matching:
 * - OSC (`ESC ]` … BEL or `ESC \`), which carries OSC-8 hyperlinks. The link
 *   text that follows the OSC is kept; only the escape and its URI go.
 * - CSI (`ESC [` …), the colors and cursor moves Vite and friends wrap the URL
 *   line in.
 * The ESC and BEL control chars in this pattern are intentional.
 */
const TERMINAL_CODE_REGEX =
  // eslint-disable-next-line no-control-regex
  /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-9;?]*[ -/]*[@-~]/g

/**
 * A port conflict that ends the server. "Port 5173 is in use, trying another
 * one" (Vite, Next without -p) is NOT one: the server moves to a free port and
 * prints that URL, so only the "already in use" / EADDRINUSE wording counts.
 */
const PORT_IN_USE_REGEX =
  /EADDRINUSE|address already in use|\bport\s+\d+\s+is\s+already\s+(?:in\s+use|being\s+used)/i

/**
 * How long a match off a preferred line, or one cut off at the end of the
 * output so far, waits for a better one before it is emitted.
 */
export const URL_SETTLE_MS = 500

/** Largest tail we'll keep buffered between chunks to handle URLs that span chunk boundaries. */
const TAIL_BUFFER_LIMIT = 512

/** Largest log tail we'll retain for the "paste URL manually" fallback UX. */
const LOG_TAIL_LIMIT = 2048

export interface PreviewUrlDetectorOptions {
  /** Called exactly once, when the URL is settled. */
  onUrl: (url: string) => void
  /**
   * Called at most once, when a port conflict was printed and no URL followed
   * within the settle window. `port` is null when the line didn't name one.
   */
  onPortInUse?: (port: number | null) => void
}

/**
 * Stateful parser. Construct one per session, feed it stdout chunks, dispose
 * when the session reaches `ready` (or `stopped` / `crashed`).
 *
 * Usage:
 *   const detector = createPreviewUrlDetector({ onUrl: (u) => { ... } })
 *   pty.onData((chunk) => detector.feed(chunk))
 *   // when done:
 *   detector.dispose()
 */
export interface PreviewUrlDetector {
  /** Feed a stdout chunk. Safe to call after the URL has been detected — becomes a no-op except for log-tail tracking. */
  feed(chunk: string): void
  /** Whether the URL has already been emitted. */
  hasMatched(): boolean
  /** The last ~2KB of stdout (with terminal codes stripped). Used for the "URL not detected" fallback UX. */
  getLogTail(): string
  /**
   * The port conflict seen before any URL, or null. Kept after dispose so a
   * server that exits inside the settle window still reports the conflict.
   */
  getPortConflict(): { port: number | null } | null
  /** Stop accepting input and release the buffer. Idempotent. */
  dispose(): void
}

interface Candidate {
  url: string
  preferred: boolean
}

/** Remove OSC (incl. OSC-8 hyperlinks) and CSI sequences. */
export function stripTerminalCodes(text: string): string {
  return text.replace(TERMINAL_CODE_REGEX, '')
}

/** The full line of `text` around index `at`. */
function lineAt(text: string, at: number): string {
  const start = text.lastIndexOf('\n', at) + 1
  const end = text.indexOf('\n', at)
  return text.slice(start, end === -1 ? text.length : end)
}

/** The port a conflict line names: "port 3000 …", or the last ":3000" on it. */
function conflictPort(line: string): number | null {
  const named = line.match(/\bport\s+(\d{2,5})\b/i)
  if (named) return Number(named[1])
  const colons = [...line.matchAll(/:(\d{2,5})\b/g)]
  return colons.length > 0 ? Number(colons[colons.length - 1][1]) : null
}

export function createPreviewUrlDetector(opts: PreviewUrlDetectorOptions): PreviewUrlDetector {
  let tailBuffer = '' // raw unmatched suffix carried across chunks
  let logTail = '' // most-recent stdout for fallback UX
  let matched = false
  let disposed = false
  let candidate: Candidate | null = null
  let portConflict: { port: number | null } | null = null
  let settleTimer: ReturnType<typeof setTimeout> | null = null

  function emit(url: string): void {
    matched = true
    candidate = null
    tailBuffer = ''
    clearSettle()
    try {
      opts.onUrl(url)
    } catch {
      // Never let consumer errors break the parser
    }
  }

  function clearSettle(): void {
    if (settleTimer) clearTimeout(settleTimer)
    settleTimer = null
  }

  function armSettle(): void {
    if (settleTimer) return
    settleTimer = setTimeout(() => {
      settleTimer = null
      if (disposed || matched) return
      if (candidate) emit(candidate.url)
      else if (portConflict) {
        try {
          opts.onPortInUse?.(portConflict.port)
        } catch {
          // Never let consumer errors break the parser
        }
      }
    }, URL_SETTLE_MS)
  }

  function feed(rawChunk: string): void {
    if (disposed) return
    if (typeof rawChunk !== 'string' || rawChunk.length === 0) return

    // Always update the log tail, even after a match — useful for surfacing
    // dev-server warnings to the renderer post-detection.
    logTail = (logTail + stripTerminalCodes(rawChunk)).slice(-LOG_TAIL_LIMIT)

    if (matched) return

    // Strip after joining, so an escape split across chunks still goes.
    const raw = tailBuffer + rawChunk
    const haystack = stripTerminalCodes(raw)

    for (const match of haystack.matchAll(LOCALHOST_URL_REGEX)) {
      // Trim trailing punctuation that often glues onto a logged URL
      // ("Local: http://localhost:5173/," "open http://localhost:3000.").
      const url = match[0].replace(/[.,;:!?)\]}'"`>]+$/, '')
      const at = match.index ?? 0
      const preferred = PREFERRED_LINE_REGEX.test(lineAt(haystack, at))
      // A match running to the end of the output so far may be cut off.
      const complete = at + match[0].length < haystack.length
      if (preferred && complete) {
        emit(url)
        return
      }
      // Keep the best so far: a preferred line beats any other, and a later
      // match that extends the held one (the rest of a cut-off URL) replaces it.
      if (
        !candidate ||
        (preferred && !candidate.preferred) ||
        (url !== candidate.url && url.startsWith(candidate.url))
      ) {
        candidate = { url, preferred }
      }
    }

    if (!portConflict) {
      const conflict = haystack.match(PORT_IN_USE_REGEX)
      if (conflict) portConflict = { port: conflictPort(lineAt(haystack, conflict.index ?? 0)) }
    }

    if (candidate || portConflict) armSettle()

    // Keep a tail of the output so a URL split across chunk boundaries can
    // still be matched on the next feed.
    tailBuffer = raw.length > TAIL_BUFFER_LIMIT ? raw.slice(-TAIL_BUFFER_LIMIT) : raw
  }

  function hasMatched(): boolean {
    return matched
  }

  function getLogTail(): string {
    return logTail
  }

  function getPortConflict(): { port: number | null } | null {
    return matched ? null : portConflict
  }

  function dispose(): void {
    disposed = true
    tailBuffer = ''
    candidate = null
    clearSettle()
  }

  return { feed, hasMatched, getLogTail, getPortConflict, dispose }
}
