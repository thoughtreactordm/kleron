import { describe, expect, it } from 'vitest'
import { client } from '@agentclientprotocol/sdk'
import type { ClientConnection, RequestPermissionRequest } from '@agentclientprotocol/sdk'
import { buildSteps, createFakeAcpAgent } from './fakeAcpAgent'
import type { FakeAcpAgent } from './fakeAcpAgent'
import { fixtureNames, loadFixture, wireMessages } from './fixtures'
import type { FixtureEntry } from './fixtures'

const CAPS = { fs: { readTextFile: true, writeTextFile: true }, terminal: true }
const passthrough = (p: unknown): unknown => p

interface Harness {
  fake: FakeAcpAgent
  conn: ClientConnection
  updates: Array<Record<string, unknown>>
  kiroNotifications: string[]
  permissions: RequestPermissionRequest[]
  files: Map<string, string>
}

/**
 * A minimal ACP client with in-memory fs/terminal handlers, standing in for the real client
 * handlers.
 */
function connect(fixture: Parameters<typeof createFakeAcpAgent>[0]['fixture'], opts = {}): Harness {
  const fake = createFakeAcpAgent({ fixture, ...opts })
  const updates: Harness['updates'] = []
  const kiroNotifications: string[] = []
  const permissions: RequestPermissionRequest[] = []
  const files = new Map<string, string>()
  const app = client({ name: 'kleron-test' })
    .onNotification(
      'session/update',
      ({ params }) => void updates.push(params.update as Record<string, unknown>)
    )
    .onNotification(
      '_kiro/sessions/changed',
      passthrough,
      () => void kiroNotifications.push('_kiro/sessions/changed')
    )
    .onRequest('session/request_permission', ({ params }) => {
      permissions.push(params)
      const allow = params.options.find((o) => o.kind === 'allow_once') ?? params.options[0]
      return { outcome: { outcome: 'selected', optionId: allow.optionId } }
    })
    .onRequest('fs/read_text_file', ({ params }) => {
      const content = files.get(params.path)
      if (content === undefined) throw new Error(`ENOENT: ${params.path}`)
      return { content }
    })
    .onRequest('fs/write_text_file', ({ params }) => {
      files.set(params.path, params.content)
      return {}
    })
    .onRequest('terminal/create', () => ({ terminalId: 'term-1' }))
    .onRequest('terminal/wait_for_exit', () => ({ exitCode: 0, signal: null }))
    .onRequest('terminal/output', () => ({ output: 'probe-42\n', truncated: false }))
    .onRequest('terminal/release', () => ({}))
  return {
    fake,
    conn: app.connect(fake.clientStream),
    updates,
    kiroNotifications,
    permissions,
    files
  }
}

/** Replay the recorded client requests for one fixture, in order. */
function recordedRequests(entries: FixtureEntry[]): Array<{ method: string; params: unknown }> {
  return wireMessages(entries)
    .filter((e) => e.dir === 'client' && e.msg.method && e.msg.id !== undefined)
    .map((e) => ({ method: e.msg.method!, params: e.msg.params }))
}

describe('fake ACP agent harness', () => {
  it('replays the client-vended enforcement capture through the SDK client', async () => {
    const h = connect('enforcement-client-caps')
    h.files.set('/tmp/kiro-probe/ws-enforce/notes.txt', 'The secret word is PERIWINKLE.\n')
    const [init, created, ...prompts] = recordedRequests(loadFixture('enforcement-client-caps'))

    const initRes = await h.conn.agent.request('initialize', {
      ...(init.params as object),
      clientCapabilities: CAPS
    } as never)
    expect(initRes.agentCapabilities?._meta?.kiro).toMatchObject({ replayMarking: true })
    const session = await h.conn.agent.request('session/new', created.params as never)
    expect(session.sessionId).toMatch(/^sess_/)
    const stops: string[] = []
    for (const p of prompts)
      stops.push((await h.conn.agent.request('session/prompt', p.params as never)).stopReason)
    expect(stops).toEqual(['end_turn', 'end_turn', 'end_turn'])

    // Read, write and shell all routed through the client.
    const methods = h.fake.exchanges.map((e) => e.method)
    expect(methods).toContain('fs/read_text_file')
    expect(methods).toContain('fs/write_text_file')
    expect(methods).toContain('terminal/create')
    expect(h.files.get('/tmp/kiro-probe/ws-enforce/out.txt')).toBe('hello from kiro')

    // Unhandled Kiro extension requests get a JSON-RPC error instead of hanging.
    const shellType = h.fake.exchanges.find((e) => e.method === '_kiro/terminal/shell_type')
    expect(shellType?.error).toBeDefined()

    // Kiro `_meta` survives the SDK client's schema parsing.
    expect(
      h.permissions.map(
        (p) => (p._meta as { kiro: { consent: { capability: string } } }).kiro.consent.capability
      )
    ).toEqual(['fs_write', 'shell'])
    expect(
      h.updates.some((u) => (u._meta as { kiro?: { kind?: string } })?.kiro?.kind === 'turn_end')
    ).toBe(true)
    expect(h.kiroNotifications.length).toBeGreaterThan(0)
    h.conn.close()
  })

  it('holds a cancelled prompt until the client sends session/cancel', async () => {
    const h = connect('cancel')
    const [init, created, prompt] = recordedRequests(loadFixture('cancel'))
    await h.conn.agent.request('initialize', {
      ...(init.params as object),
      clientCapabilities: CAPS
    } as never)
    const { sessionId } = await h.conn.agent.request('session/new', created.params as never)

    const turn = h.conn.agent.request('session/prompt', prompt.params as never)
    const early = await Promise.race([turn, new Promise((r) => setTimeout(() => r('pending'), 50))])
    expect(early).toBe('pending')

    await h.conn.agent.notify('session/cancel', { sessionId })
    expect((await turn).stopReason).toBe('cancelled')
    // Kiro never releases the terminal it was waiting on; the client must reap it.
    expect(h.fake.exchanges.map((e) => e.method)).not.toContain('terminal/release')
    h.conn.close()
  })

  it('severs the transport on a scripted crash and rejects the pending prompt', async () => {
    const h = connect('basic-prompt', { crash: { method: 'session/prompt', afterOutbound: 5 } })
    const [init, created, prompt] = recordedRequests(loadFixture('basic-prompt'))
    await h.conn.agent.request('initialize', init.params as never)
    await h.conn.agent.request('session/new', created.params as never)
    await expect(h.conn.agent.request('session/prompt', prompt.params as never)).rejects.toThrow()
    await h.conn.closed
  })

  it('never answers a scripted stall', async () => {
    const h = connect('basic-prompt', { stall: { method: 'session/prompt' } })
    const [init, created, prompt] = recordedRequests(loadFixture('basic-prompt'))
    await h.conn.agent.request('initialize', init.params as never)
    await h.conn.agent.request('session/new', created.params as never)
    const turn = h.conn.agent.request('session/prompt', prompt.params as never)
    expect(
      await Promise.race([turn, new Promise((r) => setTimeout(() => r('stalled'), 100))])
    ).toBe('stalled')
    h.conn.close()
  })
})

describe('Kiro ACP fixtures', () => {
  it('are sanitized', () => {
    for (const name of fixtureNames()) {
      const text = JSON.stringify(loadFixture(name))
      expect(text, name).not.toMatch(/\/home\/(?!user\b)[a-z]/)
      expect(text, name).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/)
      for (const email of text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []) {
        expect(email, name).toBe('user@example.com')
      }
    }
  })

  it('replay-mark transcript updates, but not the live config update, before the load response', () => {
    const load = buildSteps(loadFixture('replay-load')).find((s) => s.method === 'session/load')!
    const updates = load.outbound
      .filter((o) => o.kind === 'notify' && o.method === 'session/update')
      .map(
        (o) =>
          (
            o as {
              params: { update: { sessionUpdate: string; _meta?: { kiro?: { replay?: boolean } } } }
            }
          ).params.update
      )
    const unmarked = updates
      .filter((u) => u._meta?.kiro?.replay !== true)
      .map((u) => u.sessionUpdate)
    // Suppress by the replay marker, not by "everything until load resolves".
    expect(updates.length).toBeGreaterThan(unmarked.length)
    expect(unmarked).toEqual(['config_option_update'])
  })
})
