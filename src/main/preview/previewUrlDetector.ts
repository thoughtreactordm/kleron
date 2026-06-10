// =============================================================================
// Phase X — Preview Mode — Preview URL Detector
// =============================================================================
// Stateful parser over PTY stdout chunks. Emits the first http(s)://localhost
// (or 127.0.0.1 / 0.0.0.0) URL it sees and then stops scanning. Designed to
// be reusable across Vite, Next, Nuxt, Astro, Remix, SvelteKit and any other
// dev server that prints "Local: http://localhost:5173/" or a close variant.
//
// The detector is intentionally lazy-regex, not framework-aware. The WS-A
// spec calls this out as a known sharp edge: when it eventually breaks
// (containerized dev servers, tunnel URLs, exotic bind addresses), the mode
// of failure is "nothing happens when the user clicks Run". The fallback path
// in PreviewSessionManager surfaces a "URL not detected" UX hook for that
// case rather than spinning forever.
//
// Reference: WS-A — Preview Session Layer §Deliverables (previewUrlDetector.ts)
// and §Risks ("URL detection is lazy-regex, not framework-aware").
// =============================================================================

/**
 * Match an http or https URL pointing at localhost / 127.0.0.1 / 0.0.0.0,
 * with an optional port and an optional path. The detector deliberately does
 * NOT bind on a non-localhost address — those are surfaced via the fallback
 * "paste URL manually" UX rather than auto-detected, since they may belong
 * to an unrelated tool sharing the PTY.
 */
// The path char class excludes the ESC control char (intentional), so the
// no-control-regex rule is disabled inline on the pattern below.
const LOCALHOST_URL_REGEX =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?(?:\/[^\s'"`<>\u001b]*)?/i // eslint-disable-line no-control-regex

// Strip ANSI escape sequences (color codes, cursor moves, etc.). Vite and
// friends color the URL line with bold/cyan; if we don't strip these the
// regex sometimes splits across the escape boundary on chunk edges.
// The ESC control char in this pattern is intentional.
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_REGEX = new RegExp('\u001b\\[[0-9;?]*[ -/]*[@-~]', 'g')

/** Largest tail we'll keep buffered between chunks to handle URLs that span chunk boundaries. */
const TAIL_BUFFER_LIMIT = 512

/** Largest log tail we'll retain for the "paste URL manually" fallback UX. */
const LOG_TAIL_LIMIT = 2048

export interface PreviewUrlDetectorOptions {
  /** Called exactly once, the first time a localhost URL is matched. */
  onUrl: (url: string) => void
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
  /** The last ~2KB of stdout (with ANSI stripped). Used for the "URL not detected" fallback UX. */
  getLogTail(): string
  /** Stop accepting input and release the buffer. Idempotent. */
  dispose(): void
}

export function createPreviewUrlDetector(opts: PreviewUrlDetectorOptions): PreviewUrlDetector {
  let tailBuffer = '' // unmatched suffix carried across chunks
  let logTail = '' // most-recent stdout for fallback UX
  let matched = false
  let disposed = false

  function feed(rawChunk: string): void {
    if (disposed) return
    if (typeof rawChunk !== 'string' || rawChunk.length === 0) return

    const cleaned = rawChunk.replace(ANSI_ESCAPE_REGEX, '')

    // Always update the log tail, even after a match — useful for surfacing
    // dev-server warnings to the renderer post-detection.
    logTail = (logTail + cleaned).slice(-LOG_TAIL_LIMIT)

    if (matched) return

    const haystack = tailBuffer + cleaned
    const match = haystack.match(LOCALHOST_URL_REGEX)
    if (match && match[0]) {
      // Trim trailing punctuation that often glues onto a logged URL
      // ("Local: http://localhost:5173/," "open http://localhost:3000.").
      const url = match[0].replace(/[.,;:!?)\]}'"`>]+$/, '')
      matched = true
      tailBuffer = ''
      try {
        opts.onUrl(url)
      } catch {
        // Never let consumer errors break the parser
      }
      return
    }

    // No match yet — keep a tail of the haystack so a URL split across
    // chunk boundaries can still be matched on the next feed.
    tailBuffer = haystack.length > TAIL_BUFFER_LIMIT ? haystack.slice(-TAIL_BUFFER_LIMIT) : haystack
  }

  function hasMatched(): boolean {
    return matched
  }

  function getLogTail(): string {
    return logTail
  }

  function dispose(): void {
    disposed = true
    tailBuffer = ''
  }

  return { feed, hasMatched, getLogTail, dispose }
}
