import { describe, it, expect } from 'vitest'
import {
  PreviewSessionBuffer,
  redactHeaders,
  redactUrl,
  isSensitiveHeader,
  MAX_CONSOLE_ENTRIES,
  MAX_NETWORK_ENTRIES,
  IN_FLIGHT_STALE_MS,
  type CdpConsoleApiCalled,
  type CdpRequestWillBeSent
} from './previewReadbackBuffer'

function consoleEvent(type: string, text: string): CdpConsoleApiCalled {
  return { type, args: [{ type: 'string', value: text }], timestamp: 0 }
}

describe('PreviewSessionBuffer — console', () => {
  it('maps console types to levels and counts errors/warnings', () => {
    const b = new PreviewSessionBuffer()
    b.recordConsoleApi(consoleEvent('log', 'hello'), 1)
    b.recordConsoleApi(consoleEvent('warning', 'careful'), 2)
    b.recordConsoleApi(consoleEvent('error', 'boom'), 3)

    const res = b.readConsole()
    expect(res.totalCount).toBe(3)
    expect(res.errorCount).toBe(1)
    expect(res.warningCount).toBe(1)
    expect(res.entries.map((e) => e.level)).toEqual(['log', 'warn', 'error'])
  })

  it('records uncaught exceptions as error entries with a stack source', () => {
    const b = new PreviewSessionBuffer()
    b.recordException(
      {
        timestamp: 0,
        exceptionDetails: {
          text: 'Uncaught',
          exception: { className: 'TypeError', description: 'TypeError: x is not a function' },
          url: 'http://localhost:5173/app.js',
          lineNumber: 41
        }
      },
      5
    )
    const res = b.readConsole({ level: 'error' })
    expect(res.entries).toHaveLength(1)
    expect(res.entries[0].level).toBe('error')
    expect(res.entries[0].text).toContain('TypeError')
    expect(res.entries[0].source).toBe('http://localhost:5173/app.js')
    // CDP lines are 0-based; entries are 1-based.
    expect(res.entries[0].line).toBe(42)
  })

  it('keeps a frame on line 0 as line 1', () => {
    const b = new PreviewSessionBuffer()
    b.recordConsoleApi(
      {
        ...consoleEvent('error', 'first line'),
        stackTrace: {
          callFrames: [{ url: 'http://localhost/a.js', lineNumber: 0, functionName: '' }]
        }
      },
      1
    )
    expect(b.readConsole().entries[0].line).toBe(1)
  })

  it('filters by minimum level', () => {
    const b = new PreviewSessionBuffer()
    b.recordConsoleApi(consoleEvent('debug', 'd'), 1)
    b.recordConsoleApi(consoleEvent('log', 'l'), 2)
    b.recordConsoleApi(consoleEvent('warning', 'w'), 3)
    b.recordConsoleApi(consoleEvent('error', 'e'), 4)

    expect(b.readConsole({ level: 'error' }).entries.map((e) => e.text)).toEqual(['e'])
    expect(b.readConsole({ level: 'warn' }).entries.map((e) => e.text)).toEqual(['w', 'e'])
    expect(b.readConsole({ level: 'debug' }).entries).toHaveLength(4)
  })

  it('filters by since (poll only new lines)', () => {
    const b = new PreviewSessionBuffer()
    b.recordConsoleApi(consoleEvent('log', 'old'), 100)
    b.recordConsoleApi(consoleEvent('log', 'new'), 200)
    expect(b.readConsole({ since: 100 }).entries.map((e) => e.text)).toEqual(['new'])
  })

  it('truncates a huge console payload', () => {
    const b = new PreviewSessionBuffer()
    b.recordConsoleApi(consoleEvent('log', 'x'.repeat(5000)), 1)
    const [entry] = b.readConsole().entries
    expect(entry.text.length).toBeLessThan(1000)
    expect(entry.text).toContain('truncated')
  })

  it('bounds the ring and reports what was dropped', () => {
    const b = new PreviewSessionBuffer()
    const n = MAX_CONSOLE_ENTRIES + 50
    for (let i = 0; i < n; i++) b.recordConsoleApi(consoleEvent('log', `m${i}`), i + 1)
    const res = b.readConsole()
    expect(res.droppedCount).toBe(50)
    // The oldest 50 were evicted; the newest survive.
    expect(res.entries.at(-1)?.text).toBe(`m${n - 1}`)
    expect(res.entries.some((e) => e.text === 'm0')).toBe(false)
  })

  it('keeps errors even when a chatty log would exceed the result cap', () => {
    const b = new PreviewSessionBuffer()
    b.recordConsoleApi(consoleEvent('error', 'the-one-error'), 1)
    for (let i = 0; i < 400; i++) b.recordConsoleApi(consoleEvent('log', `chatter${i}`), i + 2)
    const res = b.readConsole()
    expect(res.entries.some((e) => e.text === 'the-one-error')).toBe(true)
  })

  it('adds no plain logs once errors alone fill the result cap', () => {
    const b = new PreviewSessionBuffer()
    for (let i = 0; i < 200; i++) b.recordConsoleApi(consoleEvent('error', `error${i}`), i + 1)
    for (let i = 0; i < 50; i++) b.recordConsoleApi(consoleEvent('log', `log${i}`), 201 + i)
    expect(b.readConsole().entries).toHaveLength(200)
  })
})

describe('PreviewSessionBuffer — network', () => {
  function request(id: string, url: string, method = 'GET'): CdpRequestWillBeSent {
    return { requestId: id, timestamp: 0, request: { url, method }, type: 'Fetch' }
  }

  it('correlates request → response and defaults to failures only', () => {
    const b = new PreviewSessionBuffer()
    b.recordRequest(request('1', 'http://localhost/ok'), 1)
    b.recordResponse({
      requestId: '1',
      response: { url: 'http://localhost/ok', status: 200, mimeType: 'application/json' }
    })
    b.recordRequest(request('2', 'http://localhost/missing'), 2)
    b.recordResponse({
      requestId: '2',
      response: { url: 'http://localhost/missing', status: 404, mimeType: 'text/html' }
    })

    const failed = b.readNetwork()
    expect(failed.totalCount).toBe(2)
    expect(failed.failedCount).toBe(1)
    expect(failed.entries).toHaveLength(1)
    expect(failed.entries[0].status).toBe(404)

    const all = b.readNetwork({ failedOnly: false })
    expect(all.entries).toHaveLength(2)
  })

  it('adds no successful requests once failures alone fill the result cap', () => {
    const b = new PreviewSessionBuffer()
    for (let i = 0; i < 120; i++) {
      const url = `http://localhost/${i}`
      b.recordRequest(request(String(i), url), i)
      b.recordResponse({
        requestId: String(i),
        response: { url, status: i < 100 ? 500 : 200, mimeType: 'text/html' }
      })
    }
    expect(b.readNetwork({ failedOnly: false }).entries).toHaveLength(100)
  })

  it('marks connection failures and captures the failure text', () => {
    const b = new PreviewSessionBuffer()
    b.recordRequest(request('1', 'http://localhost/api'), 1)
    b.recordLoadingFailed(
      { requestId: '1', timestamp: 0, errorText: 'net::ERR_CONNECTION_REFUSED' },
      5
    )
    const res = b.readNetwork()
    expect(res.entries[0].failed).toBe(true)
    expect(res.entries[0].failureText).toBe('net::ERR_CONNECTION_REFUSED')
    expect(res.entries[0].durationMs).toBe(4)
  })

  it('redacts Authorization-class request headers', () => {
    const b = new PreviewSessionBuffer()
    b.recordRequest(
      {
        requestId: '1',
        timestamp: 0,
        type: 'Fetch',
        request: {
          url: 'http://localhost/api',
          method: 'GET',
          headers: {
            Authorization: 'Bearer sk-secret-token',
            Cookie: 'session=abc',
            'Content-Type': 'application/json'
          }
        }
      },
      1
    )
    b.recordLoadingFailed({ requestId: '1', timestamp: 0, errorText: 'boom' }, 2)
    const [entry] = b.readNetwork().entries
    expect(entry.requestHeaders?.Authorization).toBe('[redacted]')
    expect(entry.requestHeaders?.Cookie).toBe('[redacted]')
    expect(entry.requestHeaders?.['Content-Type']).toBe('application/json')
    // The secret never appears anywhere in the serialized result.
    expect(JSON.stringify(entry)).not.toContain('sk-secret-token')
  })

  it('closes a redirect hop instead of orphaning it', () => {
    const b = new PreviewSessionBuffer()
    b.recordRequest(request('r', 'http://localhost/old'), 10)
    b.recordRequest(
      {
        ...request('r', 'http://localhost/new'),
        redirectResponse: { url: 'http://localhost/old', status: 301, mimeType: 'text/html' }
      },
      25
    )
    b.recordResponse({
      requestId: 'r',
      response: { url: 'http://localhost/new', status: 200, mimeType: 'text/html' }
    })
    b.recordLoadingFinished({ requestId: 'r', timestamp: 0, encodedDataLength: 1 }, 40)

    const entries = b.readNetwork({ failedOnly: false }).entries
    expect(entries.map((e) => [e.url, e.status, e.durationMs])).toEqual([
      ['http://localhost/old', 301, 15],
      ['http://localhost/new', 200, 15]
    ])
  })

  it('evicting an old redirect hop keeps the live hop correlated', () => {
    const b = new PreviewSessionBuffer()
    b.recordRequest(request('r', 'http://localhost/old'), 1)
    for (let i = 0; i < MAX_NETWORK_ENTRIES - 1; i++) {
      b.recordRequest(request(`f${i}`, `http://localhost/f${i}`), 2)
    }
    // Pushes the ring over capacity, evicting the first hop of 'r'.
    b.recordRequest(
      {
        ...request('r', 'http://localhost/new'),
        redirectResponse: { url: 'http://localhost/old', status: 302 }
      },
      3
    )
    b.recordResponse({
      requestId: 'r',
      response: { url: 'http://localhost/new', status: 500, mimeType: 'text/html' }
    })
    const failed = b.readNetwork().entries
    expect(failed.map((e) => [e.url, e.status])).toEqual([['http://localhost/new', 500]])
  })

  it('bounds the network ring and reports drops', () => {
    const b = new PreviewSessionBuffer()
    const n = MAX_NETWORK_ENTRIES + 20
    for (let i = 0; i < n; i++) {
      b.recordRequest(request(`r${i}`, `http://localhost/${i}`), i + 1)
      b.recordLoadingFailed({ requestId: `r${i}`, timestamp: 0, errorText: 'x' }, i + 2)
    }
    const res = b.readNetwork()
    expect(res.droppedCount).toBe(20)
  })
})

describe('redaction helpers', () => {
  it('flags sensitive header names', () => {
    expect(isSensitiveHeader('authorization')).toBe(true)
    expect(isSensitiveHeader('X-Api-Key')).toBe(true)
    expect(isSensitiveHeader('x-session-token')).toBe(true)
    expect(isSensitiveHeader('content-type')).toBe(false)
    expect(isSensitiveHeader('accept')).toBe(false)
  })

  it('blanks token-ish query params but leaves the rest', () => {
    const out = redactUrl('http://localhost/api?page=2&access_token=abc123&q=hi')
    expect(out).toContain('page=2')
    expect(out).toContain('q=hi')
    expect(out).toContain('access_token=%5Bredacted%5D')
    expect(out).not.toContain('abc123')
  })

  it('leaves a clean URL untouched', () => {
    expect(redactUrl('http://localhost/api?page=2')).toBe('http://localhost/api?page=2')
  })

  it('redactHeaders returns undefined for no headers', () => {
    expect(redactHeaders(undefined)).toBeUndefined()
  })
})

describe('PreviewSessionBuffer — network activity (WS18-13 settle)', () => {
  function req(id: string, type?: string): CdpRequestWillBeSent {
    return {
      requestId: id,
      timestamp: 0,
      type,
      request: { url: `http://localhost/${id}`, method: 'GET' }
    }
  }

  it('counts requests until they finish or fail', () => {
    const b = new PreviewSessionBuffer()
    b.recordRequest(req('1', 'Script'), 100)
    b.recordRequest(req('2', 'Fetch'), 110)
    expect(b.networkActivity(120)).toEqual({ inFlight: 2, quietForMs: 10 })
    b.recordLoadingFinished({ requestId: '1', timestamp: 0, encodedDataLength: 0 }, 150)
    b.recordLoadingFailed({ requestId: '2', timestamp: 0, errorText: 'x' }, 200)
    expect(b.networkActivity(700)).toEqual({ inFlight: 0, quietForMs: 500 })
  })

  it('never counts streams, and drops long polls', () => {
    const b = new PreviewSessionBuffer()
    b.recordRequest(req('sse', 'EventSource'), 0)
    b.recordRequest(req('ws', 'WebSocket'), 0)
    expect(b.networkActivity(1).inFlight).toBe(0)
    b.recordRequest(req('poll', 'XHR'), 0)
    expect(b.networkActivity(IN_FLIGHT_STALE_MS + 1).inFlight).toBe(0)
  })
})
