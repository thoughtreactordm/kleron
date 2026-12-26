// @vitest-environment node
// WS38-4: Host / Origin refusal, the token-free bearer route, and the 0600
// Claude config file with its startup sweep.
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'fs'
import { join } from 'path'
import * as os from 'os'
import { request } from 'http'

const userData = vi.hoisted((): { dir: string } => ({ dir: '' }))

vi.mock('electron', (): { app: { getPath: () => string; getVersion: () => string } } => ({
  app: {
    getPath: (): string => userData.dir,
    getVersion: (): string => '0.0.0-test'
  }
}))
vi.mock(
  '../windowBroadcast',
  (): { broadcast: ReturnType<typeof vi.fn>; onBroadcast: () => () => void } => ({
    broadcast: vi.fn(),
    onBroadcast: (): (() => void) => (): void => {}
  })
)

import { closeAllChatDatabases } from '../ChatDatabase'
import { KleronMcpService, refuseRequest } from '../KleronMcpService'

userData.dir = mkdtempSync(join(os.tmpdir(), 'kleron-mcp-hardening-'))
const mcpDir = join(userData.dir, 'mcp')

afterAll((): void => {
  closeAllChatDatabases()
  rmSync(userData.dir, { recursive: true, force: true })
})

const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'hardening-test', version: '0.0.0' }
  }
})

/** POST an MCP initialize to `url`, with `headers` layered over the usual ones. */
function post(url: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers
      }
    })
    req.on('response', (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.on('error', reject)
    req.end(INITIALIZE)
  })
}

describe('refuseRequest', (): void => {
  it('accepts the loopback host on the bridge port, by address or by name', (): void => {
    expect(refuseRequest({ host: '127.0.0.1:4100' }, 4100)).toBeNull()
    expect(refuseRequest({ host: 'localhost:4100' }, 4100)).toBeNull()
    expect(refuseRequest({ host: 'LOCALHOST:4100' }, 4100)).toBeNull()
  })

  it('refuses a foreign host, a wrong port, or no host at all', (): void => {
    expect(refuseRequest({ host: 'evil.example' }, 4100)).toBe('host')
    expect(refuseRequest({ host: 'evil.example:4100' }, 4100)).toBe('host')
    expect(refuseRequest({ host: '127.0.0.1:4101' }, 4100)).toBe('host')
    expect(refuseRequest({ host: '127.0.0.1' }, 4100)).toBe('host')
    expect(refuseRequest({}, 4100)).toBe('host')
  })

  it('refuses any Origin, even a loopback one', (): void => {
    expect(refuseRequest({ host: '127.0.0.1:4100', origin: 'http://127.0.0.1:4100' }, 4100)).toBe(
      'origin'
    )
    expect(refuseRequest({ host: '127.0.0.1:4100', origin: 'null' }, 4100)).toBe('origin')
  })
})

describe('KleronMcpService — request hardening (WS38-4)', (): void => {
  const svc = new KleronMcpService()

  afterEach(async (): Promise<void> => {
    await svc.stopAll()
  })

  it('answers 403 to a rebound Host or any Origin, even with a valid token', async (): Promise<void> => {
    const ep = await svc.issueSession({ conversationId: 'c-host', brand: 'openai' })
    expect(await post(ep.url, { Host: 'evil.example' })).toBe(403)
    expect(await post(ep.url, { Host: `evil.example:${ep.port}` })).toBe(403)
    expect(await post(ep.url, { Origin: 'https://evil.example' })).toBe(403)
    expect(await post(ep.url)).toBe(200)
    expect(await post(ep.url, { Host: `localhost:${ep.port}` })).toBe(200)
  })

  it('refuses a gate POST from a foreign Host too', async (): Promise<void> => {
    const gate = await svc.openGate(() => '{}')
    expect(await post(gate.url, { Host: 'evil.example' })).toBe(403)
    expect(await post(gate.url)).toBe(200)
    gate.close()
  })

  it('serves the token-free route from the bearer header alone', async (): Promise<void> => {
    const ep = await svc.issueSession({ conversationId: 'c-bearer', brand: 'openai' })
    expect(ep.headerAuthUrl).toBe(`http://127.0.0.1:${ep.port}/mcp`)
    expect(ep.headerAuthUrl).not.toContain(ep.sessionToken)
    expect(await post(ep.headerAuthUrl, { Authorization: `Bearer ${ep.bearerToken}` })).toBe(200)
    expect(await post(ep.headerAuthUrl)).toBe(401)
    expect(await post(ep.headerAuthUrl, { Authorization: 'Bearer wrong' })).toBe(401)
    expect(await post(ep.headerAuthUrl, { Authorization: ep.bearerToken })).toBe(401)
    svc.revoke(ep.sessionToken)
    expect(await post(ep.headerAuthUrl, { Authorization: `Bearer ${ep.bearerToken}` })).toBe(401)
  })

  it('still refuses a mismatched bearer on the path-token route', async (): Promise<void> => {
    const ep = await svc.issueSession({ conversationId: 'c-mismatch', brand: 'openai' })
    expect(await post(ep.url, { Authorization: 'Bearer other' })).toBe(401)
    expect(await post(ep.url, { Authorization: `Bearer ${ep.bearerToken}` })).toBe(200)
  })

  it('writes every Claude session a 0600 config file and deletes it on revoke', async (): Promise<void> => {
    const ep = await svc.issueSession({
      conversationId: 'c-claude',
      brand: 'claude',
      transport: 'stream-session'
    })
    expect(ep.configFilePath).toBe(join(mcpDir, `kleron-${ep.sessionToken}.json`))
    const path = ep.configFilePath as string
    expect(JSON.parse(readFileSync(path, 'utf-8'))).toEqual({
      mcpServers: { kleron: { type: 'http', url: ep.url } }
    })
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
    svc.revoke(ep.sessionToken)
    await vi.waitFor(() => expect(existsSync(path)).toBe(false))
  })

  it('writes no config file for a brand that does not read one', async (): Promise<void> => {
    const ep = await svc.issueSession({ conversationId: 'c-codex', brand: 'openai' })
    expect(ep.configFilePath).toBeUndefined()
  })
})

describe('KleronMcpService — startup sweep (WS38-4)', (): void => {
  it('removes leftover kleron-*.json files and nothing else, once', async (): Promise<void> => {
    mkdirSync(mcpDir, { recursive: true })
    const stale = join(mcpDir, 'kleron-00000000-dead-beef-0000-000000000000.json')
    const other = join(mcpDir, 'notes.json')
    writeFileSync(stale, '{}')
    writeFileSync(other, '{}')

    const svc = new KleronMcpService()
    await svc.sweepStaleConfigFiles()
    expect(existsSync(stale)).toBe(false)
    expect(existsSync(other)).toBe(true)

    // A session issued after the sweep keeps its file through a second call.
    const ep = await svc.issueSession({ conversationId: 'c-after', brand: 'claude' })
    await svc.sweepStaleConfigFiles()
    expect(existsSync(ep.configFilePath as string)).toBe(true)
    await svc.stopAll()
  })

  it('is a no-op when the mcp dir does not exist yet', async (): Promise<void> => {
    const svc = new KleronMcpService()
    rmSync(mcpDir, { recursive: true, force: true })
    await expect(svc.sweepStaleConfigFiles()).resolves.toBeUndefined()
  })
})
