import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { URL_SETTLE_MS, createPreviewUrlDetector, stripTerminalCodes } from './previewUrlDetector'

const ESC = '\u001b'
const BEL = '\u0007'

/** A detector that records what it emits. */
function detect(): {
  feed: (chunk: string) => void
  urls: string[]
  ports: (number | null)[]
  detector: ReturnType<typeof createPreviewUrlDetector>
} {
  const urls: string[] = []
  const ports: (number | null)[] = []
  const detector = createPreviewUrlDetector({
    onUrl: (url) => urls.push(url),
    onPortInUse: (port) => ports.push(port)
  })
  return { feed: (chunk) => detector.feed(chunk), urls, ports, detector }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('createPreviewUrlDetector', () => {
  it('emits a "Local:" line at once', () => {
    const { feed, urls } = detect()
    feed('  VITE v5.0.0  ready in 300 ms\n\n  ➜  Local:   http://localhost:5173/\n')
    expect(urls).toEqual(['http://localhost:5173/'])
  })

  it('emits a "ready" line at once', () => {
    const { feed, urls } = detect()
    feed('ready - started server on 0.0.0.0:3000, url: http://localhost:3000\n')
    expect(urls).toEqual(['http://localhost:3000'])
  })

  it('prefers the Local: line over an earlier localhost URL in the same output', () => {
    const { feed, urls } = detect()
    feed('[api] proxying /api to http://localhost:8080\n  ➜  Local:   http://localhost:5173/\n')
    expect(urls).toEqual(['http://localhost:5173/'])
  })

  it('prefers a Local: line arriving inside the settle window', () => {
    const { feed, urls } = detect()
    feed('[api] proxying /api to http://localhost:8080\n')
    expect(urls).toEqual([])
    vi.advanceTimersByTime(URL_SETTLE_MS / 2)
    feed('  ➜  Local:   http://localhost:5173/\n')
    expect(urls).toEqual(['http://localhost:5173/'])
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(urls).toEqual(['http://localhost:5173/'])
  })

  it('falls back to the first localhost URL after the settle window', () => {
    const { feed, urls } = detect()
    feed('Server listening on http://127.0.0.1:4000\n')
    expect(urls).toEqual([])
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(urls).toEqual(['http://127.0.0.1:4000'])
  })

  it('matches [::1]', () => {
    const { feed, urls } = detect()
    feed('  Local:   http://[::1]:5173/\n')
    expect(urls).toEqual(['http://[::1]:5173/'])
  })

  it('strips OSC-8 hyperlinks (ST and BEL terminated)', () => {
    const st = detect()
    st.feed(
      `  ➜  Local:   ${ESC}]8;;http://localhost:5173/${ESC}\\http://localhost:5173/${ESC}]8;;${ESC}\\\n`
    )
    expect(st.urls).toEqual(['http://localhost:5173/'])

    const bel = detect()
    bel.feed(
      `  Local: ${ESC}]8;;http://localhost:3000/${BEL}http://localhost:3000/${ESC}]8;;${BEL}\n`
    )
    expect(bel.urls).toEqual(['http://localhost:3000/'])
  })

  it('strips colour codes around the URL', () => {
    const { feed, urls } = detect()
    feed(
      `  ${ESC}[32m➜${ESC}[39m  ${ESC}[1mLocal${ESC}[22m:   ${ESC}[36mhttp://localhost:${ESC}[1m5173${ESC}[22m/${ESC}[39m\n`
    )
    expect(urls).toEqual(['http://localhost:5173/'])
  })

  it('joins a URL split across chunks', () => {
    const { feed, urls } = detect()
    feed('  ➜  Local:   http://localhost:51')
    expect(urls).toEqual([])
    feed('73/\n')
    expect(urls).toEqual(['http://localhost:5173/'])
  })

  it('joins an escape sequence split across chunks', () => {
    const { feed, urls } = detect()
    feed(`  Local:   ${ESC}[3`)
    feed('6mhttp://localhost:5173/\n')
    expect(urls).toEqual(['http://localhost:5173/'])
  })

  it('trims trailing punctuation', () => {
    const { feed, urls } = detect()
    feed('Local: http://localhost:3000/,\n')
    expect(urls).toEqual(['http://localhost:3000/'])
  })

  it('emits once', () => {
    const { feed, urls } = detect()
    feed('Local: http://localhost:3000/\n')
    feed('Local: http://localhost:4000/\n')
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(urls).toEqual(['http://localhost:3000/'])
  })

  it('ignores non-localhost URLs', () => {
    const { feed, urls } = detect()
    feed('  ➜  Network: http://192.168.1.4:5173/\n')
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(urls).toEqual([])
  })

  it('emits nothing after dispose', () => {
    const { feed, urls, detector } = detect()
    feed('listening on http://localhost:3000\n')
    detector.dispose()
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(urls).toEqual([])
  })
})

describe('port conflicts', () => {
  it('reports EADDRINUSE with the port', () => {
    const { feed, urls, ports, detector } = detect()
    feed('Error: listen EADDRINUSE: address already in use :::3000\n')
    expect(detector.getPortConflict()).toEqual({ port: 3000 })
    expect(ports).toEqual([])
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(ports).toEqual([3000])
    expect(urls).toEqual([])
  })

  it("reports Vite's strictPort error", () => {
    const { feed, ports } = detect()
    feed('error when starting dev server:\nError: Port 5173 is already in use\n')
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(ports).toEqual([5173])
  })

  it('reports a bind error without a recognisable port as null', () => {
    const { feed, ports } = detect()
    feed('bind: address already in use\n')
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(ports).toEqual([null])
  })

  it('does not report a server that moves to another port', () => {
    const { feed, urls, ports, detector } = detect()
    feed('Port 5173 is in use, trying another one...\n')
    feed('  ➜  Local:   http://localhost:5174/\n')
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(urls).toEqual(['http://localhost:5174/'])
    expect(ports).toEqual([])
    expect(detector.getPortConflict()).toBeNull()
  })

  it('lets a URL inside the settle window win over the conflict', () => {
    const { feed, urls, ports } = detect()
    feed('[hmr] EADDRINUSE 24678, falling back\n')
    feed('listening on http://localhost:3000\n')
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(urls).toEqual(['http://localhost:3000'])
    expect(ports).toEqual([])
  })

  it('keeps the conflict readable after dispose', () => {
    const { feed, ports, detector } = detect()
    feed('Error: listen EADDRINUSE: address already in use 127.0.0.1:8080\n')
    detector.dispose()
    vi.advanceTimersByTime(URL_SETTLE_MS)
    expect(ports).toEqual([])
    expect(detector.getPortConflict()).toEqual({ port: 8080 })
  })
})

describe('stripTerminalCodes', () => {
  it('keeps link text and drops the OSC-8 wrapper', () => {
    expect(stripTerminalCodes(`${ESC}]8;;https://x.dev${ESC}\\docs${ESC}]8;;${ESC}\\`)).toBe('docs')
  })
})
