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
    'widgets.enabled': {}
  } as Record<string, unknown>,
  settingsListeners: new Set<(next: Record<string, unknown>) => void>(),
  broadcast: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'userData' ? h.userData : h.home),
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

const diag = vi.hoisted(() => ({
  records: [] as Array<{
    level: string
    tag: string
    msg: string
    data?: Record<string, unknown>
  }>
}))
vi.mock('../../../diagnostics/record', () => ({
  recordDiagnostic: (r: (typeof diag.records)[number]) => {
    diag.records.push(r)
    return true
  }
}))

import { buildSanitizedBackendEnv, WidgetBackendManager } from '../WidgetBackendManager'
import { widgetRegistry } from '../WidgetRegistryService'
import { clearWidgetLogs, readWidgetLogs, recordWidgetLog } from '../widgetDevLog'
import { hashWidgetFolder } from '../widgetHash'
import type {
  WidgetBackendConfig,
  WidgetBackendEvent,
  WidgetBackendStatusEvent,
  WidgetManifest
} from '../../../../shared/widgets'

function setSetting(key: string, value: unknown): void {
  h.settings[key] = value
  for (const listener of h.settingsListeners) listener({ ...h.settings })
}

function makeBackendManifest(
  id: string,
  backend: WidgetBackendConfig,
  grantPermission = true
): WidgetManifest {
  return {
    apiVersion: 3,
    id,
    name: id,
    author: 'kleron-test',
    type: 'rich',
    icon: 'i-tabler-terminal-2',
    trigger: {},
    backend,
    permissions: grantPermission ? { 'backend.process': true } : {}
  }
}

const ECHO_COMPANION_JS = `
const readline = require('readline');
console.log('companion non-protocol stdout boot');
console.error('companion stderr boot');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (method === 'ping') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { pong: params?.value ?? 'ok', pid: process.pid } }) + '\\n');
    return;
  }
  if (method === 'env') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { ...process.env } }) + '\\n');
    return;
  }
  if (method === 'emitNotification') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: params.event, params: params.payload }) + '\\n');
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { sent: true } }) + '\\n');
    return;
  }
  if (method === 'fail') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: params?.message || 'boom' } }) + '\\n');
    return;
  }
  if (method === 'slow') {
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: 'late' }) + '\\n');
    }, params?.ms ?? 2000);
    return;
  }
  if (method === 'logLines') {
    console.log('plain stdout log');
    console.error('plain stderr log');
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: true }) + '\\n');
    return;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found' } }) + '\\n');
});
`

/** Answers like the echo companion, but takes a moment to exit when told to stop. */
const SLOW_EXIT_COMPANION_JS = `${ECHO_COMPANION_JS}
setInterval(() => {}, 1000);
process.on('SIGTERM', () => setTimeout(() => process.exit(0), 100));
`

const CRASH_COMPANION_JS = `
console.error('fatal crash');
process.exit(1);
`

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`)
}

describe('buildSanitizedBackendEnv', () => {
  it('strips host secrets, injects Kleron metadata, and forwards only allowlisted vars', () => {
    const env = buildSanitizedBackendEnv({
      widgetId: 'demo',
      dataDir: '/tmp/data',
      runtime: 'node',
      allowlist: ['ALLOWED_FLAG', 'KLERON_BACKEND_MODE', 'ELECTRON_RUN_AS_NODE', 'MISSING_VAR'],
      platformIsWindows: false,
      sourceEnv: {
        PATH: '/usr/bin:/bin',
        HOME: '/home/tester',
        TMPDIR: '/tmp',
        ANTHROPIC_API_KEY: 'sk-ant-secret',
        OPENAI_API_KEY: 'sk-openai-secret',
        GITHUB_TOKEN: 'ghp_secret',
        ALLOWED_FLAG: 'yes',
        KLERON_BACKEND_MODE: 'hijack',
        ELECTRON_RUN_AS_NODE: '0'
      }
    })

    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect(env.GITHUB_TOKEN).toBeUndefined()
    expect(env.MISSING_VAR).toBeUndefined()
    expect(env.ALLOWED_FLAG).toBe('yes')
    expect(env.PATH).toBe('/usr/bin:/bin')
    expect(env.HOME).toBe('/home/tester')
    expect(env.TMPDIR).toBe('/tmp')
    expect(env.KLERON_WIDGET_ID).toBe('demo')
    expect(env.KLERON_WIDGET_DATA_DIR).toBe('/tmp/data')
    expect(env.KLERON_BACKEND_MODE).toBe('rpc')
    expect(env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('uses login shell PATH and omits ELECTRON_RUN_AS_NODE for system-node', () => {
    const env = buildSanitizedBackendEnv({
      widgetId: 'native',
      dataDir: '/tmp/native-data',
      runtime: 'system-node',
      loginPath: '/opt/homebrew/bin:/usr/bin:/bin',
      platformIsWindows: false,
      sourceEnv: {
        PATH: '/usr/bin',
        HOME: '/home/tester',
        SECRET_KEY: 'nope'
      }
    })

    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin:/bin')
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.SECRET_KEY).toBeUndefined()
    expect(env.KLERON_BACKEND_MODE).toBe('rpc')
  })
})

describe('WidgetBackendManager', () => {
  let rootDir: string
  let manager: WidgetBackendManager
  let events: WidgetBackendEvent[]
  let statuses: WidgetBackendStatusEvent[]

  beforeAll(() => {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-backend-mgr-')))
    h.home = path.join(base, 'home')
    h.userData = path.join(base, 'userData')
    rootDir = path.join(h.home, '.kleron', 'widgets')
    fs.mkdirSync(rootDir, { recursive: true })
    fs.mkdirSync(h.userData, { recursive: true })
  })

  afterAll(() => {
    widgetRegistry.setManifests([])
    const base = path.dirname(h.home)
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })

  beforeEach(() => {
    h.settings = {
      'widgets.allowBackends': true,
      'widgets.devMode': true,
      'widgets.enabled': {}
    }
    h.broadcast.mockClear()
    events = []
    statuses = []
    manager = new WidgetBackendManager({
      defaultCallTimeoutMs: 2000,
      stopGraceMs: 200,
      backoffBaseMs: 25,
      backoffMaxMs: 100,
      maxRestarts: 2,
      stableUptimeMs: 5000,
      sourceEnv: () => ({
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: process.env.HOME ?? os.homedir(),
        TMPDIR: os.tmpdir(),
        ANTHROPIC_API_KEY: 'sk-host-secret',
        OPENAI_API_KEY: 'sk-openai-secret',
        ALLOWED_CUSTOM_VAR: 'allowed-value'
      }),
      emitEvent: (p) => events.push(p),
      emitStatus: (p) => statuses.push(p)
    })
  })

  afterEach(async () => {
    await manager.dispose()
    widgetRegistry.setManifests([])
  })

  function writeGlobalWidget(
    id: string,
    script: string,
    backendOverrides: Partial<WidgetBackendConfig> = {}
  ): WidgetManifest {
    const dir = path.join(rootDir, id)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'backend.js'), script, 'utf8')
    const manifest = makeBackendManifest(id, {
      entry: 'backend.js',
      runtime: 'node',
      ...backendOverrides
    })
    clearWidgetLogs(id)
    return manifest
  }

  it('spawns companion, performs JSON-RPC call round-trip, pushes onEvent, and propagates errors & timeouts', async () => {
    const m = writeGlobalWidget('echo-rpc', ECHO_COMPANION_JS, { env: ['ALLOWED_CUSTOM_VAR'] })
    widgetRegistry.setManifests([m])

    const res = await manager.call<{ pong: string; pid: number }>('echo-rpc', 'ping', {
      value: 'hello'
    })
    expect(res.pong).toBe('hello')
    expect(typeof res.pid).toBe('number')
    expect(manager.status('echo-rpc')).toEqual({ state: 'running' })
    expect(statuses.map((s) => s.status.state)).toContain('starting')
    expect(statuses.map((s) => s.status.state)).toContain('running')

    const listenerEvents: WidgetBackendEvent[] = []
    const off = manager.onEvent((ev) => listenerEvents.push(ev))
    await manager.call('echo-rpc', 'emitNotification', {
      event: 'metrics:tick',
      payload: { cpu: 12 }
    })
    await waitFor(() => events.length === 1)
    expect(events[0]).toEqual({
      widgetId: 'echo-rpc',
      event: 'metrics:tick',
      payload: { cpu: 12 }
    })
    expect(listenerEvents).toEqual(events)
    off()

    const childEnv = await manager.call<Record<string, string | undefined>>('echo-rpc', 'env')
    expect(childEnv.ANTHROPIC_API_KEY).toBeUndefined()
    expect(childEnv.OPENAI_API_KEY).toBeUndefined()
    expect(childEnv.ALLOWED_CUSTOM_VAR).toBe('allowed-value')
    expect(childEnv.KLERON_WIDGET_ID).toBe('echo-rpc')
    expect(childEnv.KLERON_BACKEND_MODE).toBe('rpc')
    expect(childEnv.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(childEnv.KLERON_WIDGET_DATA_DIR).toBe(path.join(rootDir, 'echo-rpc', 'data'))

    await expect(
      manager.call('echo-rpc', 'fail', { message: 'custom backend failure' })
    ).rejects.toThrow('custom backend failure')

    await expect(manager.call('echo-rpc', 'slow', { ms: 2000 }, 150)).rejects.toThrow(/timed out/i)
  })

  it('captures non-protocol stdout, stderr, and lifecycle events under source: backend in unified dev logs', async () => {
    const m = writeGlobalWidget('log-demo', ECHO_COMPANION_JS)
    widgetRegistry.setManifests([m])

    recordWidgetLog('log-demo', { level: 'info', source: 'ui', message: 'ui booted' })
    await manager.call('log-demo', 'logLines')
    await waitFor(() =>
      readWidgetLogs('log-demo').some(
        (e) => e.source === 'backend' && e.message.includes('plain stderr log')
      )
    )
    await manager.stop('log-demo', 'test')

    const timeline = readWidgetLogs('log-demo')
    expect(timeline.some((e) => e.source === 'ui' && e.message === 'ui booted')).toBe(true)
    expect(
      timeline.some(
        (e) =>
          e.source === 'backend' &&
          e.level === 'info' &&
          e.message.includes('companion non-protocol stdout boot')
      )
    ).toBe(true)
    expect(
      timeline.some(
        (e) =>
          e.source === 'backend' &&
          e.level === 'error' &&
          e.message.includes('companion stderr boot')
      )
    ).toBe(true)
    expect(
      timeline.some(
        (e) =>
          e.source === 'backend' && e.level === 'info' && e.message.includes('plain stdout log')
      )
    ).toBe(true)
    expect(
      timeline.some(
        (e) =>
          e.source === 'backend' && e.level === 'error' && e.message.includes('plain stderr log')
      )
    ).toBe(true)
    expect(
      timeline.some((e) => e.source === 'backend' && e.message.includes('companion stopped'))
    ).toBe(true)
  })

  it('supports opt-in runtime: system-node via resolveSystemNode without ELECTRON_RUN_AS_NODE', async () => {
    const resolveSystemNode = vi.fn((entryPath: string) => ({
      command: process.execPath,
      args: [entryPath],
      path: process.env.PATH ?? '/usr/bin:/bin'
    }))
    await manager.dispose()
    manager = new WidgetBackendManager({
      stopGraceMs: 200,
      resolveSystemNode,
      emitEvent: (p) => events.push(p),
      emitStatus: (p) => statuses.push(p)
    })

    const m = writeGlobalWidget('sys-node', ECHO_COMPANION_JS, { runtime: 'system-node' })
    widgetRegistry.setManifests([m])

    const childEnv = await manager.call<Record<string, string | undefined>>('sys-node', 'env')
    expect(resolveSystemNode).toHaveBeenCalledTimes(1)
    expect(childEnv.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(childEnv.KLERON_BACKEND_MODE).toBe('rpc')
  })

  it('rejects backend.entry escaping the widget folder via symlink', async () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-outside-'))
    const outside = path.join(outsideDir, 'outside.js')
    fs.writeFileSync(outside, ECHO_COMPANION_JS, 'utf8')
    const dir = path.join(rootDir, 'escape-widget')
    fs.mkdirSync(dir, { recursive: true })
    const linkPath = path.join(dir, 'escape')
    if (fs.existsSync(linkPath)) fs.rmSync(linkPath, { force: true })
    fs.symlinkSync(outsideDir, linkPath, 'junction')
    try {
      const m = makeBackendManifest('escape-widget', { entry: 'escape/outside.js' })
      widgetRegistry.setManifests([m])
      await expect(manager.start('escape-widget')).rejects.toThrow(/escapes/i)
    } finally {
      fs.rmSync(linkPath, { force: true })
      fs.rmSync(outsideDir, { recursive: true, force: true })
    }
  })

  it('caps crash loops with bounded exponential backoff and recovers on restart()', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    diag.records.length = 0
    try {
      const m = writeGlobalWidget('crasher', CRASH_COMPANION_JS, { restartPolicy: 'on-failure' })
      widgetRegistry.setManifests([m])

      await manager.start('crasher')
      await waitFor(() => manager.status('crasher').state === 'crashed', 4000)

      const crashed = manager.status('crasher')
      expect(crashed.state).toBe('crashed')
      expect(crashed.error).toMatch(/crashed 3 times/i)
      expect(diag.records).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          tag: 'widget-backend',
          data: expect.objectContaining({ widgetId: 'crasher' })
        })
      )

      await expect(manager.call('crasher', 'ping')).rejects.toThrow(/crashed/i)

      fs.writeFileSync(path.join(rootDir, 'crasher', 'backend.js'), ECHO_COMPANION_JS, 'utf8')
      const restarted = await manager.restart('crasher')
      expect(restarted).toEqual({ state: 'running' })
      const ping = await manager.call<{ pong: string }>('crasher', 'ping', { value: 'recovered' })
      expect(ping.pong).toBe('recovered')
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('runs one companion when a call arrives during restart()', async () => {
    widgetRegistry.setManifests([writeGlobalWidget('slow-exit', SLOW_EXIT_COMPANION_JS)])
    const ping = (): Promise<{ pid: number }> => manager.call('slow-exit', 'ping')
    const first = await ping()
    diag.records.length = 0

    const [, during] = await Promise.all([manager.restart('slow-exit'), ping()])

    expect(during.pid).not.toBe(first.pid)
    expect((await ping()).pid).toBe(during.pid)
    expect(manager.status('slow-exit').state).toBe('running')
    expect(diag.records.filter((r) => r.msg === 'spawning companion')).toHaveLength(1)
  })

  it('honors widgets.allowBackends global kill switch immediately', async () => {
    manager.install()
    const m = writeGlobalWidget('kill-me', ECHO_COMPANION_JS)
    widgetRegistry.setManifests([m])

    const ping = await manager.call<{ pong: string }>('kill-me', 'ping')
    expect(ping.pong).toBe('ok')
    expect(manager.status('kill-me').state).toBe('running')

    setSetting('widgets.allowBackends', false)
    await waitFor(() => manager.status('kill-me').state === 'stopped')

    await expect(manager.call('kill-me', 'ping')).rejects.toThrow(/disabled/i)
  })

  it('starts a companion again when backends are switched back on while it is stopping', async () => {
    manager.install()
    widgetRegistry.setManifests([writeGlobalWidget('slow-exit', SLOW_EXIT_COMPANION_JS)])
    const first = await manager.call<{ pid: number }>('slow-exit', 'ping')
    diag.records.length = 0

    setSetting('widgets.allowBackends', false)
    setSetting('widgets.allowBackends', true)

    await waitFor(() => diag.records.some((r) => r.msg === 'spawning companion'))
    await waitFor(() => manager.status('slow-exit').state === 'running')
    expect((await manager.call<{ pid: number }>('slow-exit', 'ping')).pid).not.toBe(first.pid)
  })

  it('supports hash-pinned project-local widgets and kills immediately on trust revocation or space close', async () => {
    manager.install()
    const projDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-proj-backend-')))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      fs.writeFileSync(path.join(projDir, 'index.html'), '<h1>ok</h1>')
      fs.writeFileSync(path.join(projDir, 'backend.js'), ECHO_COMPANION_JS)
      const hashed = hashWidgetFolder(projDir)
      expect(hashed.ok).toBe(true)
      const trustedHash = hashed.ok ? hashed.hash : ''

      const projId = 'proj-comp--1234abcd'
      const projManifest = makeBackendManifest(projId, { entry: 'backend.js' })
      widgetRegistry.setManifests(
        [],
        [{ manifest: projManifest, spaceId: 'space-1', dir: projDir, trustedHash }]
      )

      const first = await manager.call<{ pong: string; pid: number }>(projId, 'ping', {
        value: 'proj'
      })
      expect(first.pong).toBe('proj')
      expect(manager.status(projId).state).toBe('running')

      fs.writeFileSync(path.join(projDir, 'backend.js'), `${ECHO_COMPANION_JS}\n// tampered\n`)
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000)
      try {
        await expect(manager.call(projId, 'ping')).rejects.toThrow('denied')
      } finally {
        nowSpy.mockRestore()
      }

      await waitFor(() => {
        try {
          process.kill(first.pid, 0)
          return false
        } catch {
          return true
        }
      })
      expect(manager.status(projId).state).toBe('stopped')

      const globalManifest = writeGlobalWidget('global-keep', ECHO_COMPANION_JS)
      const rehashed = hashWidgetFolder(projDir)
      expect(rehashed.ok).toBe(true)
      widgetRegistry.setManifests(
        [globalManifest],
        [
          {
            manifest: projManifest,
            spaceId: 'space-1',
            dir: projDir,
            trustedHash: rehashed.ok ? rehashed.hash : ''
          }
        ]
      )
      await manager.call('global-keep', 'ping')
      await manager.call(projId, 'ping')
      expect(manager.status('global-keep').state).toBe('running')
      expect(manager.status(projId).state).toBe('running')

      await manager.stopForSpace('space-1')
      expect(manager.status(projId).state).toBe('stopped')
      expect(manager.status('global-keep').state).toBe('running')
    } finally {
      warnSpy.mockRestore()
      fs.rmSync(projDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    }
  })
})
