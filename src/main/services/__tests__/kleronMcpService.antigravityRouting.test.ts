// @vitest-environment node
//
// Regression coverage for the cross-conversation MCP tool-call routing fix
// (see src/main/adapters/antigravity/session.ts header comment). Antigravity's
// language server caches ONE MCP client connection per server name across the
// whole IDE process, not per conversation, so `AntigravitySession` mints a
// unique server name per conversation derived from that conversation's Kleron
// MCP session token. The mechanism this actually depends on lives in
// `KleronMcpService`: each `issueSession()` call must hand back a distinct
// token, and an inbound tool call on session A's URL must resolve back to
// session A's conversation — never session B's, however recently B was issued
// or called, or however the two calls interleave. That is the exact bug class
// this fix exists to prevent (a call succeeding but acting on the wrong
// session — the original incident was a `rename` landing on the wrong one).
//
// These tests drive the REAL http server `KleronMcpService` binds (the actual
// entry point an external MCP client — Antigravity's language server — talks
// to), not a reimplementation of its token lookup. Only the Electron shell and
// the renderer-window broadcast are stubbed; everything else (session
// issuance, HTTP routing, auth, the real MCP server + `kleron_report_progress`
// tool handler) runs for real.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as os from 'os'

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getVersion: () => '0.0.0-test'
  }
}))
// Narrowest-module mock (not the 'electron' barrel-adjacent WindowManager graph):
// broadcasting to real BrowserWindows is irrelevant to token routing, and pulling
// in WindowManager/PopoutWindowManager drags in @electron-toolkit/utils, which
// needs a much larger 'electron' surface than this test cares about. Established
// pattern — see StreamParserService.cursor.test.ts / LoopWatcher.test.ts.
vi.mock('../windowBroadcast', () => ({ broadcast: vi.fn(), onBroadcast: () => () => {} }))

import { kleronMcpService } from '../KleronMcpService'
import { broadcast } from '../windowBroadcast'
import { settingsService } from '../SettingsService'

// A fresh profile has no experience mode, which hides every tool but the
// pre-mode whitelist (WS24-4). This suite is about routing, not gating.
vi.spyOn(settingsService, 'getMode').mockReturnValue('advanced')
import type { KleronMcpEndpoint } from '../../../shared/adapters/types'

/** Real HTTP round trip through the MCP endpoint, exactly as an external MCP client would call it. */
async function callReportProgress(
  endpoint: KleronMcpEndpoint,
  message: string,
  bearerToken: string = endpoint.sessionToken
): Promise<{ status: number; body: string }> {
  const res = await fetch(endpoint.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${bearerToken}`
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'kleron_report_progress', arguments: { message } }
    })
  })
  return { status: res.status, body: await res.text() }
}

interface BroadcastEvent {
  agentId: string
  message: string
}

/** Every synthetic `parser:event` StreamEvent broadcast so far, in order. */
function broadcastEvents(): BroadcastEvent[] {
  return vi
    .mocked(broadcast)
    .mock.calls.filter(([channel]) => channel === 'parser:event')
    .map(([, args]) => (args as BroadcastEvent[])[0])
}

/** agentId (== terminalId) of every synthetic `parser:event` broadcast so far, in order. */
function broadcastAgentIds(): string[] {
  return broadcastEvents().map((e) => e.agentId)
}

describe('KleronMcpService — per-conversation session routing (antigravity dual-conversation)', () => {
  beforeEach(() => {
    vi.mocked(broadcast).mockClear()
  })

  afterEach(async () => {
    await kleronMcpService.stopAll()
  })

  it('issues a distinct session token per conversation for the same brand', async () => {
    const epA = await kleronMcpService.issueSession({
      conversationId: 'conv-A',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-A'
    })
    const epB = await kleronMcpService.issueSession({
      conversationId: 'conv-B',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-B'
    })

    expect(epA.sessionToken).not.toBe(epB.sessionToken)

    // Mirrors session.ts's exact derivation (`kleron-${sessionToken.slice(0, 8)}`)
    // — the whole point of the fix is that this per-conversation name differs,
    // so Antigravity's server-name-keyed client cache can't collide the two.
    const serverNameA = `kleron-${epA.sessionToken.slice(0, 8)}`
    const serverNameB = `kleron-${epB.sessionToken.slice(0, 8)}`
    expect(serverNameA).not.toBe(serverNameB)
  })

  it('resolves a tool call on each conversation URL back to that conversation, not the other one', async () => {
    const epA = await kleronMcpService.issueSession({
      conversationId: 'conv-A',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-A'
    })
    const epB = await kleronMcpService.issueSession({
      conversationId: 'conv-B',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-B'
    })

    // B was issued most recently — the bug class this fix prevents is a call on
    // A's URL resolving to whichever session was issued/called last (B).
    const resA = await callReportProgress(epA, 'note from A')
    expect(resA.status).toBe(200)
    expect(JSON.parse(resA.body).result.content[0].text).toBe('{"ok":true}')

    const resB = await callReportProgress(epB, 'note from B')
    expect(resB.status).toBe(200)

    const events = broadcastEvents()

    const eventForA = events.find((e) => e.message === 'note from A')
    const eventForB = events.find((e) => e.message === 'note from B')
    expect(eventForA?.agentId).toBe('stream:conv-A')
    expect(eventForB?.agentId).toBe('stream:conv-B')
    // The failure mode this fix prevents: A's call landing under B's terminal.
    expect(eventForA?.agentId).not.toBe('stream:conv-B')
    expect(eventForB?.agentId).not.toBe('stream:conv-A')
  })

  it('resolves two concurrently in-flight tool calls to their own conversations', async () => {
    // Antigravity's own client caching bug was a race — the collision only
    // shows up when both conversations are live and calling at once, not when
    // they're called strictly one after another.
    const epA = await kleronMcpService.issueSession({
      conversationId: 'conv-A',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-A'
    })
    const epB = await kleronMcpService.issueSession({
      conversationId: 'conv-B',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-B'
    })

    const [resA, resB] = await Promise.all([
      callReportProgress(epA, 'concurrent from A'),
      callReportProgress(epB, 'concurrent from B')
    ])
    expect(resA.status).toBe(200)
    expect(resB.status).toBe(200)

    const events = broadcastEvents()
    expect(events.find((e) => e.message === 'concurrent from A')?.agentId).toBe('stream:conv-A')
    expect(events.find((e) => e.message === 'concurrent from B')?.agentId).toBe('stream:conv-B')
  })

  it('rejects a call using the wrong session token for the URL path it targets', async () => {
    const epA = await kleronMcpService.issueSession({
      conversationId: 'conv-A',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-A'
    })
    const epB = await kleronMcpService.issueSession({
      conversationId: 'conv-B',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-B'
    })

    // B's bearer token against A's URL/path token must not be honored.
    const res = await callReportProgress(epA, 'should not land', epB.sessionToken)
    expect(res.status).toBe(401)
    expect(broadcastAgentIds()).not.toContain('stream:conv-A')
  })

  it('stops routing to a revoked conversation while a sibling conversation keeps working', async () => {
    const epA = await kleronMcpService.issueSession({
      conversationId: 'conv-A',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-A'
    })
    const epB = await kleronMcpService.issueSession({
      conversationId: 'conv-B',
      brand: 'antigravity',
      transport: 'stream-session',
      terminalId: 'stream:conv-B'
    })

    kleronMcpService.revoke(epA.sessionToken)

    const resA = await callReportProgress(epA, 'after revoke A')
    expect(resA.status).toBe(401)

    const resB = await callReportProgress(epB, 'after revoke A, B still live')
    expect(resB.status).toBe(200)
    expect(broadcastAgentIds()).toContain('stream:conv-B')
    expect(broadcastAgentIds()).not.toContain('stream:conv-A')
  })
})
