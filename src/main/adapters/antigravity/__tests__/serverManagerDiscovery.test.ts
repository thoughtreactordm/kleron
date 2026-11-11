// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AntigravityServerManager, type AntigravityEndpoint } from '../AntigravityServerManager'

// The launcher probe searches the login-shell PATH first. Stub it so these
// tests never spawn the host's shell and the emptied process.env.PATH below
// is the only PATH they see.
vi.mock('../../../platform/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/environment')>()),
  resolveLoginShellPATH: () => null
}))

type TestableAntigravityServerManager = {
  discoverRunningHub: () => Promise<AntigravityEndpoint | null>
  isHealthy: (endpoint: AntigravityEndpoint) => Promise<boolean>
  runCommand: (executable: string, args: readonly string[]) => Promise<string>
  runPowerShell: (script: string) => Promise<string>
}

function freshManager(): AntigravityServerManager {
  ;(AntigravityServerManager as unknown as { instance: unknown }).instance = null
  return AntigravityServerManager.shared()
}

function testable(manager: AntigravityServerManager): TestableAntigravityServerManager {
  return manager as unknown as TestableAntigravityServerManager
}

afterEach(() => vi.restoreAllMocks())

describe('AntigravityServerManager running hub discovery', () => {
  it('attaches to a healthy macOS IDE hub using its live CSRF token and HTTPS port', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')

    const manager = freshManager()
    const tm = testable(manager)
    vi.spyOn(tm, 'runCommand').mockImplementation(async (executable) => {
      if (executable === '/bin/ps') {
        return (
          '45198 /Applications/Antigravity.app/Contents/Resources/bin/language_server ' +
          '--standalone --subclient_type hub --https_server_port 0 ' +
          '--csrf_token live-csrf --app_data_dir antigravity\n'
        )
      }
      if (executable === '/usr/sbin/lsof') {
        return 'p45198\nn127.0.0.1:57963\nn127.0.0.1:57964\n'
      }
      throw new Error(`Unexpected executable: ${executable}`)
    })
    const healthy = vi
      .spyOn(tm, 'isHealthy')
      .mockImplementation(async (endpoint) => endpoint.httpsPort === 57964)

    await expect(tm.discoverRunningHub()).resolves.toMatchObject({
      httpsPort: 57964,
      csrf: 'live-csrf',
      owned: false
    })
    expect(healthy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        httpsPort: 57963,
        csrf: 'live-csrf',
        owned: false
      })
    )
    expect(healthy).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        httpsPort: 57964,
        csrf: 'live-csrf',
        owned: false
      })
    )
  })

  // The hub listens on both a TLS and a plain-HTTP port, and their numeric
  // order is incidental to the IDE build: observed inverted 2026-09-15, where
  // 1792 spoke plain HTTP and 51717 spoke TLS. Picking the lower port made
  // every RPC fail the TLS handshake, discovery returned null, and Kleron
  // would spawn a second language_server rather than attach to the user's
  // running editor. macOS already probes each listener; Windows must too.
  it('attaches to the Windows hub port that answers, not the lowest-numbered one', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')

    const manager = freshManager()
    const tm = testable(manager)
    vi.spyOn(tm, 'runPowerShell').mockResolvedValue('live-csrf|1792,51717\n')
    const healthy = vi
      .spyOn(tm, 'isHealthy')
      .mockImplementation(async (endpoint) => endpoint.httpsPort === 51717)

    await expect(tm.discoverRunningHub()).resolves.toEqual({
      httpsPort: 51717,
      csrf: 'live-csrf',
      owned: false
    })
    expect(healthy).toHaveBeenCalledWith({ httpsPort: 1792, csrf: 'live-csrf', owned: false })
  })

  it('returns null when no Windows hub port answers', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')

    const manager = freshManager()
    const tm = testable(manager)
    vi.spyOn(tm, 'runPowerShell').mockResolvedValue('live-csrf|1792,51717\n')
    vi.spyOn(tm, 'isHealthy').mockResolvedValue(false)

    await expect(tm.discoverRunningHub()).resolves.toBeNull()
  })

  // Several hubs run at once (the IDE's own, one another Kleron instance
  // spawned). Only the first was ever looked at, so when it could not be
  // attached to, a healthy one further down was missed and a duplicate spawned.
  it('moves on to the next Windows hub when the first cannot be attached to', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')

    const manager = freshManager()
    const tm = testable(manager)
    const powershell = vi
      .spyOn(tm, 'runPowerShell')
      .mockResolvedValue('ide-csrf|23801|52048\r\nkleron-csrf|51717|43992\r\n')
    vi.spyOn(tm, 'isHealthy').mockImplementation(
      async (endpoint) => endpoint.csrf === 'kleron-csrf'
    )

    await expect(tm.discoverRunningHub()).resolves.toEqual({
      httpsPort: 51717,
      csrf: 'kleron-csrf',
      owned: false,
      pid: 43992
    })
    // Other products ship a `language_server.exe` hub too; only Antigravity's are listed.
    expect(powershell.mock.calls[0][0]).toContain('--app_data_dir[= ]antigravity')
  })

  // Linux used to `return null` before discovery ran at all, so an IDE hub
  // sitting right there was never adopted -- and because the Linux binary path
  // was wrong too, the spawn fallback also failed and the provider vanished
  // from the picker entirely. Both halves are exercised here.
  it('attaches to a healthy Linux IDE hub using ss listener ports', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')

    const manager = freshManager()
    const tm = testable(manager)
    vi.spyOn(tm, 'runCommand').mockImplementation(async (executable, args) => {
      if (executable === '/bin/ps') {
        expect(args).toEqual(['-eww', '-o', 'pid=,command='])
        return (
          ' 548938 /opt/Antigravity/resources/bin/language_server --standalone ' +
          '--override_ide_name antigravity --subclient_type hub --https_server_port 0 ' +
          '--csrf_token live-csrf --app_data_dir antigravity --enable_sidecars\n'
        )
      }
      if (executable === '/usr/bin/ss') {
        return (
          'State  Recv-Q Send-Q Local Address:Port Peer Address:Port Process\n' +
          'LISTEN 0 4096 127.0.0.1:43695 0.0.0.0:* users:(("language_server",pid=548938,fd=18))\n' +
          'LISTEN 0 4096 127.0.0.1:45573 0.0.0.0:* users:(("language_server",pid=548938,fd=22))\n'
        )
      }
      throw new Error(`Unexpected executable: ${executable}`)
    })
    const healthy = vi
      .spyOn(tm, 'isHealthy')
      .mockImplementation(async (endpoint) => endpoint.httpsPort === 45573)

    await expect(tm.discoverRunningHub()).resolves.toMatchObject({
      httpsPort: 45573,
      csrf: 'live-csrf',
      owned: false
    })
    // The TLS port is not reliably the lower one, so both get probed.
    expect(healthy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        httpsPort: 43695,
        csrf: 'live-csrf',
        owned: false
      })
    )
  })

  // The hub shares a socket with the IDE process, so `ss` prints multi-owner
  // `users:` entries. Ports belonging only to some other pid must not be
  // probed as if they were the hub's.
  it('ignores ss listeners owned by a different process', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')

    const manager = freshManager()
    const tm = testable(manager)
    vi.spyOn(tm, 'runCommand').mockImplementation(async (executable) => {
      if (executable === '/bin/ps') {
        return (
          ' 548938 /opt/Antigravity/resources/bin/language_server --subclient_type hub ' +
          '--csrf_token live-csrf --app_data_dir antigravity\n'
        )
      }
      return (
        'LISTEN 0 4096 127.0.0.1:9999 0.0.0.0:* users:(("something-else",pid=1234,fd=7))\n' +
        'LISTEN 0 10 127.0.0.1:33805 0.0.0.0:* ' +
        'users:(("language_server",pid=548938,fd=64),("antigravity",pid=548790,fd=64))\n'
      )
    })
    const healthy = vi.spyOn(tm, 'isHealthy').mockResolvedValue(false)

    await expect(tm.discoverRunningHub()).resolves.toBeNull()
    expect(healthy).toHaveBeenCalledTimes(1)
    expect(healthy).toHaveBeenCalledWith(
      expect.objectContaining({ httpsPort: 33805, csrf: 'live-csrf', owned: false })
    )
  })
})

describe('AntigravityServerManager binary path resolution', () => {
  const realPath = process.env.PATH
  const realOverride = process.env.ANTIGRAVITY_LANGUAGE_SERVER

  afterEach(() => {
    process.env.PATH = realPath
    if (realOverride === undefined) delete process.env.ANTIGRAVITY_LANGUAGE_SERVER
    else process.env.ANTIGRAVITY_LANGUAGE_SERVER = realOverride
  })

  it('searches the real Linux install roots, not just ~/.local/share', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    // Empty PATH so the launcher-symlink probe cannot add a machine-specific
    // root and make this assertion depend on the host.
    process.env.PATH = ''
    delete process.env.ANTIGRAVITY_LANGUAGE_SERVER

    // Joined with the host's `path`, so normalise for a Windows test host.
    const candidates = AntigravityServerManager.binaryPathCandidates().map((c) =>
      c.replace(/\\/g, '/')
    )

    expect(candidates).toContain('/opt/Antigravity/resources/bin/language_server')
    expect(candidates.some((c) => c.endsWith('.local/share/antigravity/bin/language_server'))).toBe(
      true
    )
  })

  it('checks a per-user ~/Applications install on macOS', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    delete process.env.ANTIGRAVITY_LANGUAGE_SERVER

    const candidates = AntigravityServerManager.binaryPathCandidates().map((c) =>
      c.replace(/\\/g, '/')
    )

    expect(candidates[0]).toBe(
      '/Applications/Antigravity.app/Contents/Resources/bin/language_server'
    )
    expect(
      candidates.some(
        (c) =>
          c.endsWith('/Applications/Antigravity.app/Contents/Resources/bin/language_server') &&
          c !== candidates[0]
      )
    ).toBe(true)
  })

  it('checks the env override ahead of every built-in candidate', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    process.env.PATH = ''
    process.env.ANTIGRAVITY_LANGUAGE_SERVER = '/custom/language_server'

    expect(AntigravityServerManager.binaryPathCandidates()[0]).toBe('/custom/language_server')
  })
})
