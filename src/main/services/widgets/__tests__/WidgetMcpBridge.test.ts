import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

const h = vi.hoisted(() => ({
  home: '',
  userData: '',
  settings: {
    'widgets.allowBackends': true,
    'widgets.devMode': true,
    'widgets.enabled': {},
    'agents.mcp.enabled': true
  } as Record<string, unknown>,
  settingsListeners: new Set<(next: Record<string, unknown>) => void>(),
  broadcast: vi.fn(),
  visibleSpaceId: null as string | null,
  spacePmRoots: new Map<string, string>()
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'userData' ? h.userData : h.home),
    getVersion: () => '0.29.0-test',
    on: vi.fn()
  },
  webContents: { getAllWebContents: () => [] }
}))

vi.mock('../../SettingsService', () => ({
  settingsService: {
    get: (key: string) => h.settings[key],
    onChange: (cb: (next: Record<string, unknown>) => void) => {
      h.settingsListeners.add(cb)
      return () => h.settingsListeners.delete(cb)
    }
  }
}))

vi.mock('../../windowBroadcast', () => ({
  broadcast: (...args: unknown[]) => h.broadcast(...args)
}))

vi.mock('../../projectState', () => ({
  getVisibleSpaceId: () => h.visibleSpaceId,
  spaceIdForPmRoot: (root: string) => {
    for (const [id, pm] of h.spacePmRoots) {
      if (pm === root) return id
    }
    return null
  },
  getPmRoot: () => (h.visibleSpaceId ? (h.spacePmRoots.get(h.visibleSpaceId) ?? null) : null),
  getCurrentProjectPath: () =>
    h.visibleSpaceId ? (h.spacePmRoots.get(h.visibleSpaceId) ?? null) : null
}))

vi.mock('../../chatDbRouting', () => ({
  chatDbRouter: {
    isHubChat: () => false,
    spaceRootOf: () => undefined
  }
}))

import { CLAUDE_ADAPTER } from '../../../../shared/adapters/claude'
import { CODEX_ADAPTER } from '../../../../shared/adapters/codex'
import {
  widgetIdFromMcpServerName,
  widgetMcpAttribution,
  widgetMcpServerName,
  type WidgetBackendConfig,
  type WidgetManifest,
  type WidgetMcpStatusEvent
} from '../../../../shared/widgets'
import { AGY_DIALECT } from '../../../adapters/antigravity/agyChat'
import { KIRO_PERMISSION_DIALECT } from '../../../adapters/kiro/dialect'
import { formatToolMessage } from '../../streamParser/toolMessages'
import { kleronMcpService } from '../../KleronMcpService'
import { McpLibraryService } from '../../McpLibraryService'
import { WidgetBackendManager, widgetBackendManager } from '../WidgetBackendManager'
import { widgetRegistry } from '../WidgetRegistryService'
import { clearWidgetLogs, readWidgetLogs } from '../widgetDevLog'
import { hashWidgetFolder } from '../widgetHash'

function setSetting(key: string, value: unknown): void {
  h.settings[key] = value
  for (const listener of h.settingsListeners) listener({ ...h.settings })
}

function makeMcpManifest(
  id: string,
  backend: WidgetBackendConfig,
  grantPermission = true
): WidgetManifest {
  return {
    apiVersion: 3,
    id,
    name: `Widget ${id}`,
    author: 'kleron-test',
    type: 'rich',
    icon: 'i-tabler-cpu',
    trigger: {},
    backend,
    permissions: grantPermission ? { 'backend.process': true } : {}
  }
}

/**
 * Minimal real stdio MCP server speaking JSON-RPC 2.0 over stdin/stdout.
 * Reports its own argv, sanitized env keys, and stderr logs for verification.
 */
const FAKE_MCP_SERVER_JS = `
const readline = require('readline');
console.error('companion-mcp stderr boot line');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\\n');
}
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'test-companion-mcp', version: '1.0.0' }
      }
    });
    return;
  }
  if (method === 'notifications/initialized') return;
  if (method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          {
            name: 'inspect_env',
            description: 'Return launch mode, argv, and env info',
            inputSchema: {
              type: 'object',
              properties: { tag: { type: 'string' } }
            }
          }
        ]
      }
    });
    return;
  }
  if (method === 'tools/call') {
    console.error('companion-mcp tool invoked: ' + (params?.name || 'unknown'));
    const payload = {
      tool: params?.name,
      tag: params?.arguments?.tag ?? null,
      argv: process.argv.slice(2),
      mode: process.env.KLERON_BACKEND_MODE ?? null,
      widgetId: process.env.KLERON_WIDGET_ID ?? null,
      allowedVar: process.env.ALLOWED_VAR ?? null,
      secretLeaked: process.env.SUPER_SECRET_KEY !== undefined
    };
    send({
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(payload) }]
      }
    });
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found: ' + method } });
  }
});
`

function writeGlobalWidget(
  id: string,
  files: Record<string, string>,
  backend: WidgetBackendConfig,
  grantPermission = true
): WidgetManifest {
  const dir = path.join(h.home, '.kleron', 'widgets', id)
  fs.mkdirSync(dir, { recursive: true })
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content, 'utf8')
  }
  return makeMcpManifest(id, backend, grantPermission)
}

function writeProjectWidget(
  spaceId: string,
  folder: string,
  files: Record<string, string>,
  backend: WidgetBackendConfig
): { manifest: WidgetManifest; dir: string; hash: string; id: string } {
  const id = `${folder}--a1b2c3d4`
  const dir = path.join(h.home, 'projects', spaceId, '.kleron', 'widgets', folder)
  fs.mkdirSync(dir, { recursive: true })
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content, 'utf8')
  }
  const hashed = hashWidgetFolder(dir)
  if (!hashed.ok) throw new Error(hashed.error)
  return { manifest: makeMcpManifest(id, backend, true), dir, hash: hashed.hash, id }
}

async function postMcp(
  url: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers
    },
    body: JSON.stringify(body)
  })
  const text = await res.text()
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  return { status: res.status, json }
}

describe('Widget companion MCP bridge (WS55-7)', () => {
  let tmpRoot: string
  let manager: WidgetBackendManager

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-widget-mcp-'))
    h.home = path.join(tmpRoot, 'home')
    h.userData = path.join(tmpRoot, 'userData')
    fs.mkdirSync(h.home, { recursive: true })
    fs.mkdirSync(h.userData, { recursive: true })
  })

  afterAll(async () => {
    await kleronMcpService.stopAll()
    await widgetBackendManager.dispose()
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  beforeEach(() => {
    h.settings['widgets.allowBackends'] = true
    h.settings['widgets.devMode'] = true
    h.settings['widgets.enabled'] = {}
    h.settings['agents.mcp.enabled'] = true
    h.visibleSpaceId = null
    h.spacePmRoots.clear()
    h.broadcast.mockReset()
    widgetRegistry.setManifests([])
    manager = new WidgetBackendManager({
      sourceEnv: () => ({
        PATH: process.env.PATH,
        HOME: h.home,
        TMPDIR: os.tmpdir(),
        ALLOWED_VAR: 'safe-value',
        SUPER_SECRET_KEY: 'must-not-leak',
        KLERON_BACKEND_MODE: 'attempted-override'
      })
    })
    manager.install()
  })

  afterEach(async () => {
    await manager.dispose()
    await widgetBackendManager.dispose()
    await kleronMcpService.stopAll()
    widgetRegistry.setManifests([])
  })

  it('derives dual-channel launch specs for mcp: true vs mcp: { entry } with confined paths and sanitized env', () => {
    const sharedManifest = writeGlobalWidget(
      'shared-mcp',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      {
        entry: 'backend.js',
        runtime: 'node',
        mcp: true,
        env: ['ALLOWED_VAR', 'KLERON_BACKEND_MODE']
      }
    )
    const dedicatedManifest = writeGlobalWidget(
      'dedicated-mcp',
      { 'backend.js': FAKE_MCP_SERVER_JS, 'mcp-entry.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: { entry: 'mcp-entry.js' }, env: ['ALLOWED_VAR'] }
    )
    const systemNodeManifest = writeGlobalWidget(
      'sysnode-mcp',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'system-node', mcp: true }
    )
    const escapeManifest = writeGlobalWidget(
      'escape-mcp',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: { entry: '../outside.js' } }
    )
    const noMcpManifest = writeGlobalWidget(
      'rpc-only',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: false }
    )

    widgetRegistry.setManifests([
      sharedManifest,
      dedicatedManifest,
      systemNodeManifest,
      escapeManifest,
      noMcpManifest
    ])

    const shared = manager.resolveMcpLaunchSpec('shared-mcp')
    expect(shared).not.toBeNull()
    expect(shared!.serverName).toBe('widget-shared-mcp')
    expect(shared!.attribution).toBe('widget:shared-mcp')
    expect(shared!.dedicatedEntry).toBe(false)
    expect(shared!.command).toBe(process.execPath)
    expect(shared!.args).toEqual([shared!.entryPath, '--mcp'])
    expect(shared!.env.KLERON_BACKEND_MODE).toBe('mcp')
    expect(shared!.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(shared!.env.ALLOWED_VAR).toBe('safe-value')
    expect(shared!.env.SUPER_SECRET_KEY).toBeUndefined()

    const dedicated = manager.resolveMcpLaunchSpec('dedicated-mcp')
    expect(dedicated).not.toBeNull()
    expect(dedicated!.dedicatedEntry).toBe(true)
    expect(dedicated!.entry).toBe('mcp-entry.js')
    expect(dedicated!.args).toEqual([dedicated!.entryPath])
    expect(dedicated!.args).not.toContain('--mcp')
    expect(dedicated!.env.KLERON_BACKEND_MODE).toBe('mcp')

    const sysManager = new WidgetBackendManager({
      resolveSystemNode: (entryPath) => ({ command: '/usr/bin/node', args: [entryPath] })
    })
    const sys = sysManager.resolveMcpLaunchSpec('sysnode-mcp')
    expect(sys).not.toBeNull()
    expect(sys!.command).toBe('/usr/bin/node')
    expect(sys!.args).toEqual([sys!.entryPath, '--mcp'])
    expect(sys!.env.ELECTRON_RUN_AS_NODE).toBeUndefined()

    // Escaping path & mcp:false fail closed.
    expect(manager.resolveMcpLaunchSpec('escape-mcp')).toBeNull()
    expect(manager.resolveMcpLaunchSpec('rpc-only')).toBeNull()
  })

  it('scopes project-local widget MCP servers strictly to their owning space while exposing global ones everywhere', () => {
    const globalWidget = writeGlobalWidget(
      'global-tools',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: true }
    )
    const projA = writeProjectWidget(
      'space-a',
      'alpha-tools',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: true }
    )
    const projB = writeProjectWidget(
      'space-b',
      'beta-tools',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: true }
    )

    widgetRegistry.setManifests(
      [globalWidget],
      [
        { manifest: projA.manifest, spaceId: 'space-a', dir: projA.dir, trustedHash: projA.hash },
        { manifest: projB.manifest, spaceId: 'space-b', dir: projB.dir, trustedHash: projB.hash }
      ]
    )

    expect(manager.listMcpLaunchSpecs('space-a').map((s) => s.widgetId)).toEqual([
      projA.id,
      'global-tools'
    ])
    expect(manager.listMcpLaunchSpecs('space-b').map((s) => s.widgetId)).toEqual([
      projB.id,
      'global-tools'
    ])
    // Hub / null space sees ONLY global widget MCP servers.
    expect(manager.listMcpLaunchSpecs(null).map((s) => s.widgetId)).toEqual(['global-tools'])
    expect(manager.verifyMcpAccess(projA.id, 'space-b')).toBeNull()
    expect(manager.verifyMcpAccess(projA.id, 'space-a')).not.toBeNull()
  })

  it('spawns real companion MCP stdio server, pipes stderr to widgetDevLog, and immediately withdraws on disable or kill switch', async () => {
    const manifest = writeGlobalWidget(
      'live-mcp',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: true, env: ['ALLOWED_VAR'] }
    )
    clearWidgetLogs('live-mcp')
    widgetRegistry.setManifests([manifest])

    const statusHistory: WidgetMcpStatusEvent[] = []
    manager.onMcpStatus((ev) => statusHistory.push(ev))

    const tools = await manager.listMcpTools('live-mcp')
    expect(tools.map((t) => t.name)).toEqual(['inspect_env'])
    expect(manager.mcpStatus('live-mcp').state).toBe('running')

    const callResult = await manager.callMcpTool('live-mcp', 'inspect_env', { tag: 'hello' })
    const firstBlock = callResult.content[0]
    expect(firstBlock.type).toBe('text')
    const parsed = JSON.parse((firstBlock as { type: 'text'; text: string }).text) as Record<
      string,
      unknown
    >
    expect(parsed.argv).toEqual(['--mcp'])
    expect(parsed.mode).toBe('mcp')
    expect(parsed.widgetId).toBe('live-mcp')
    expect(parsed.allowedVar).toBe('safe-value')
    expect(parsed.secretLeaked).toBe(false)
    expect(parsed.tag).toBe('hello')

    // Companion stderr must be piped into widgetDevLog tagged source: 'backend'.
    // Stderr arrives asynchronously; wait for it instead of reading once
    // (a loaded runner otherwise flakes here).
    await vi.waitFor(
      () => {
        const logs = readWidgetLogs('live-mcp')
        expect(
          logs.some(
            (l) => l.source === 'backend' && l.message.includes('companion-mcp stderr boot')
          )
        ).toBe(true)
        expect(
          logs.some(
            (l) => l.source === 'backend' && l.message.includes('companion-mcp tool invoked')
          )
        ).toBe(true)
      },
      { timeout: 5000, interval: 50 }
    )

    // Disabling the widget withdraws its MCP server immediately.
    setSetting('widgets.enabled', { 'live-mcp': false })
    await new Promise((r) => setTimeout(r, 150))
    expect(manager.listMcpLaunchSpecs()).toEqual([])
    expect(manager.mcpStatus('live-mcp').state).toBe('stopped')
    await expect(manager.callMcpTool('live-mcp', 'inspect_env', {})).rejects.toThrow()

    // Re-enabling works, then toggling the global kill switch withdraws everything.
    setSetting('widgets.enabled', {})
    expect(manager.listMcpLaunchSpecs().map((s) => s.widgetId)).toEqual(['live-mcp'])
    await manager.listMcpTools('live-mcp')
    expect(manager.mcpStatus('live-mcp').state).toBe('running')

    setSetting('widgets.allowBackends', false)
    await new Promise((r) => setTimeout(r, 150))
    expect(manager.listMcpLaunchSpecs()).toEqual([])
    expect(manager.mcpStatus('live-mcp').state).toBe('stopped')
    expect(statusHistory.some((e) => e.status.state === 'running')).toBe(true)
  })

  it('immediately kills and marks revoked when a project-local widget hash changes', async () => {
    const proj = writeProjectWidget(
      'space-rev',
      'tamper-mcp',
      { 'mcp.js': FAKE_MCP_SERVER_JS, 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: { entry: 'mcp.js' } }
    )
    widgetRegistry.setManifests(
      [],
      [{ manifest: proj.manifest, spaceId: 'space-rev', dir: proj.dir, trustedHash: proj.hash }]
    )

    const tools = await manager.listMcpTools(proj.id, 'space-rev')
    expect(tools).toHaveLength(1)
    expect(manager.mcpStatus(proj.id).state).toBe('running')

    // Tamper with a file inside the project-local widget folder and advance past TrustedFolder's 1s TTL.
    fs.writeFileSync(path.join(proj.dir, 'mcp.js'), `${FAKE_MCP_SERVER_JS}\n// tampered\n`, 'utf8')
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000)
    try {
      // Verification detects hash mismatch, fires revoked listeners, kills MCP process, and refuses calls.
      expect(widgetRegistry.verify(proj.id)).toBe(false)
    } finally {
      nowSpy.mockRestore()
    }
    await new Promise((r) => setTimeout(r, 150))
    expect(manager.mcpStatus(proj.id).state).toBe('revoked')
    expect(manager.listMcpLaunchSpecs('space-rev')).toEqual([])
    await expect(manager.callMcpTool(proj.id, 'inspect_env', {}, 'space-rev')).rejects.toThrow()
  })

  it('bridges companion MCP over KleronMcpService with adapter injection, approval gating, and live revocation', async () => {
    widgetBackendManager.install()
    const manifest = writeGlobalWidget(
      'bridge-mcp',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: true }
    )
    widgetRegistry.setManifests([manifest])

    // Session attaches widget-<id> alongside kleron.
    const endpoint = await kleronMcpService.issueSession({
      conversationId: 'conv-bridge',
      brand: 'claude',
      transport: 'stream-session'
    })
    expect(endpoint.widgetServers).toHaveLength(1)
    const ws = endpoint.widgetServers![0]
    expect(ws.serverName).toBe('widget-bridge-mcp')
    expect(ws.attribution).toBe('widget:bridge-mcp')

    // Claude config file includes both kleron and widget-bridge-mcp.
    expect(endpoint.configFilePath).toBeTruthy()
    const writtenConfig = JSON.parse(fs.readFileSync(endpoint.configFilePath!, 'utf8')) as {
      mcpServers: Record<string, { type: string; url: string }>
    }
    expect(writtenConfig.mcpServers.kleron.url).toBe(endpoint.url)
    expect(writtenConfig.mcpServers['widget-bridge-mcp'].url).toBe(ws.url)

    // Codex adapter injects header-auth widget server without token on argv.
    const codexArgs = CODEX_ADAPTER.mcpInjection.buildArgs(endpoint)
    expect(codexArgs).toContain(`mcp_servers.widget-bridge-mcp.url="${ws.headerAuthUrl}"`)
    expect(codexArgs).toContain(
      'mcp_servers.widget-bridge-mcp.bearer_token_env_var="KLERON_MCP_TOKEN"'
    )
    expect(codexArgs.join(' ')).not.toContain(endpoint.sessionToken)

    // Claude inline fallback also includes widget servers.
    const inlineClaudeArgs = CLAUDE_ADAPTER.mcpInjection.buildArgs({
      ...endpoint,
      configFilePath: undefined
    })
    expect(inlineClaudeArgs[1]).toContain('"widget-bridge-mcp"')

    // HTTP tools/list through KleronMcpService succeeds.
    const listRes = await postMcp(ws.url, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(listRes.status).toBe(200)
    const listedTools = (listRes.json.result as { tools: Array<{ name: string }> }).tools
    expect(listedTools.map((t) => t.name)).toEqual(['inspect_env'])

    // Delegate widget-only session enforces approval gate (never auto-approved) and blocks core Kleron tools.
    const decisionMock = vi
      .fn()
      .mockResolvedValueOnce({ requestId: 'r1', behavior: 'deny', message: 'nope' })
      .mockResolvedValueOnce({ requestId: 'r2', behavior: 'allow' })
    const delSession = await kleronMcpService.issueWidgetDelegateSession({
      conversationId: 'conv-bridge',
      brand: 'claude',
      spaceId: null,
      requestDecision: decisionMock,
      wantsConfigFile: true
    })
    expect(delSession).not.toBeNull()

    // Core Kleron MCP route is refused (403) for delegate widget-only sessions.
    const coreAttempt = await postMcp(delSession!.endpoint.url, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list'
    })
    expect(coreAttempt.status).toBe(403)

    // Denied tool call never runs companion tool.
    const delWs = delSession!.widgetServers[0]
    const deniedCall = await postMcp(delWs.url, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'inspect_env', arguments: { tag: 'blocked' } }
    })
    expect(deniedCall.status).toBe(200)
    expect((deniedCall.json.result as { isError?: boolean }).isError).toBe(true)
    expect(decisionMock).toHaveBeenCalledTimes(1)

    // Approved tool call invokes companion tool and returns its output.
    const allowedCall = await postMcp(delWs.url, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'inspect_env', arguments: { tag: 'approved' } }
    })
    expect(allowedCall.status).toBe(200)
    const callRes = allowedCall.json.result as {
      isError?: boolean
      content: Array<{ type: string; text: string }>
    }
    expect(callRes.isError).not.toBe(true)
    expect(JSON.parse(callRes.content[0].text)).toMatchObject({ tag: 'approved', mode: 'mcp' })
    expect(decisionMock).toHaveBeenCalledTimes(2)

    // Disabling the widget immediately causes the active HTTP bridge route to return 403.
    setSetting('widgets.enabled', { 'bridge-mcp': false })
    await new Promise((r) => setTimeout(r, 100))
    const afterDisable = await postMcp(ws.url, { jsonrpc: '2.0', id: 5, method: 'tools/list' })
    expect(afterDisable.status).toBe(403)

    delSession!.revoke()
  })

  it('surfaces active widget MCP servers in McpLibraryService and keeps ACP auto-allow strictly off for widget servers', async () => {
    const manifest = writeGlobalWidget(
      'lib-widget',
      { 'backend.js': FAKE_MCP_SERVER_JS },
      { entry: 'backend.js', runtime: 'node', mcp: true }
    )
    widgetRegistry.setManifests([manifest])

    const lib = new McpLibraryService()
    const { entries } = await lib.list(null, null)
    const widgetEntry = entries.find((e) => e.client === 'widget' && e.widgetId === 'lib-widget')
    expect(widgetEntry).toBeDefined()
    expect(widgetEntry!.name).toBe('widget-lib-widget')
    expect(widgetEntry!.attribution).toBe('widget:lib-widget')
    expect(widgetEntry!.transport).toBe('stdio')
    expect(widgetEntry!.status).toBe('stopped')

    // ACP dialects NEVER treat widget-<id> as Kleron's own auto-allowed server.
    const widgetCall = {
      callId: 'c1',
      title: '@widget-lib-widget/inspect_env',
      serverName: 'widget-lib-widget',
      mcpTool: 'inspect_env',
      content: [],
      locations: [],
      announced: false,
      settled: false
    }
    const widgetMeta = {
      consent: { capability: 'mcp' },
      mcpTool: { identity: { serverName: 'widget-lib-widget', toolName: 'inspect_env' } }
    }
    expect(AGY_DIALECT.isOwnMcpCall(widgetCall, widgetMeta, 'kleron')).toBe(false)
    expect(KIRO_PERMISSION_DIALECT.isOwnMcpCall(widgetCall, widgetMeta, 'kleron')).toBe(false)

    // Attribution helpers & tool message formatting.
    expect(widgetMcpServerName('lib-widget')).toBe('widget-lib-widget')
    expect(widgetMcpAttribution('lib-widget')).toBe('widget:lib-widget')
    expect(widgetIdFromMcpServerName('widget-lib-widget')).toBe('lib-widget')
    expect(widgetIdFromMcpServerName('kleron')).toBeNull()
    expect(formatToolMessage('mcp__widget-lib-widget__inspect_env')).toBe(
      'widget:lib-widget: inspect env'
    )
  })
})
