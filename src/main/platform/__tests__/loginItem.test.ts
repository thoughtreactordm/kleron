import { describe, expect, it, vi, type Mock } from 'vitest'
import path from 'path'

vi.mock('electron', () => ({ app: {} }))

import {
  HIDDEN_FLAG,
  createLoginItem,
  type LoginItem,
  type LoginItemDeps,
  type StartAtLoginState
} from '../loginItem'

function harness(partial: Partial<LoginItemDeps> & Pick<LoginItemDeps, 'platform'>): {
  item: LoginItem
  files: Map<string, string>
  madeDirs: string[]
  setLoginItemSettings: Mock<LoginItemDeps['app']['setLoginItemSettings']>
  getLoginItemSettings: Mock<LoginItemDeps['app']['getLoginItemSettings']>
  run: Mock<LoginItemDeps['run']>
  warn: Mock<LoginItemDeps['warn']>
  setWasOpenedAtLogin: (value: boolean) => void
} {
  const files = new Map<string, string>()
  const madeDirs: string[] = []
  const filesystem = {
    existsSync(target: string): boolean {
      return files.has(target)
    },
    readFileSync(target: string): string {
      const data = files.get(target)
      if (data === undefined) throw new Error(`ENOENT: ${target}`)
      return data
    },
    mkdirSync(target: string): void {
      madeDirs.push(target)
    },
    writeFileSync(target: string, data: string): void {
      files.set(target, data)
    },
    rmSync(target: string): void {
      files.delete(target)
    }
  } as LoginItemDeps['fs']

  let openAtLogin = false
  let wasOpenedAtLogin = false
  const setLoginItemSettings = vi.fn<LoginItemDeps['app']['setLoginItemSettings']>((settings) => {
    openAtLogin = settings.openAtLogin
  })
  const getLoginItemSettings = vi.fn<LoginItemDeps['app']['getLoginItemSettings']>(() => ({
    openAtLogin,
    wasOpenedAtLogin
  }))
  const run = vi.fn<LoginItemDeps['run']>(() => {
    throw new Error('unexpected command')
  })
  const warn = vi.fn<LoginItemDeps['warn']>()

  const deps: LoginItemDeps = {
    platform: partial.platform,
    env: partial.env ?? {},
    argv: partial.argv ?? [],
    homedir: partial.homedir ?? '/home/tester',
    execPath: partial.execPath ?? '/tmp/squashfs/kleron',
    isPackaged: partial.isPackaged ?? true,
    appPath: partial.appPath ?? '/home/tester/kleron',
    app: { setLoginItemSettings, getLoginItemSettings },
    fs: filesystem,
    run,
    warn
  }

  return {
    item: createLoginItem(deps),
    files,
    madeDirs,
    setLoginItemSettings,
    getLoginItemSettings,
    run,
    warn,
    setWasOpenedAtLogin(value: boolean): void {
      wasOpenedAtLogin = value
    }
  }
}

function desktopPath(configHome: string): string {
  return path.join(configHome, 'autostart', 'kleron.desktop')
}

function decodePowerShell(args: string[]): string {
  const encoded = args[args.indexOf('-EncodedCommand') + 1] ?? ''
  return Buffer.from(encoded, 'base64').toString('utf16le')
}

describe('platform/loginItem', () => {
  it('exports the hidden argv flag', () => {
    expect(HIDDEN_FLAG).toBe('--hidden')
  })

  it('on linux, writes an XDG autostart file for a packaged AppImage and never persists execPath', () => {
    const configHome = '/home/tester/.config-xdg'
    const appImage = '/home/tester/My Apps/Kleron.AppImage'
    const execPath = '/tmp/squashfs-root/kleron'
    const { item, files, madeDirs } = harness({
      platform: 'linux',
      env: { APPIMAGE: appImage, XDG_CONFIG_HOME: configHome },
      execPath,
      isPackaged: true
    })

    const state = item.setStartAtLogin(true)
    const file = desktopPath(configHome)
    const exec = `Exec="${appImage}" --hidden`
    expect(madeDirs).toEqual([path.dirname(file)])
    expect(files.get(file)).toBe(
      [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Kleron',
        'Comment=Start Kleron hidden so Familiar can keep running',
        exec,
        'NoDisplay=true',
        'X-GNOME-Autostart-enabled=true',
        ''
      ].join('\n')
    )
    expect(files.get(file)).not.toContain(execPath)
    expect(state).toEqual({
      enabled: true,
      method: 'xdg-autostart',
      hint: `exec-once = "${appImage}" --hidden`
    })
  })

  it('on linux, quotes a desktop-entry argument that contains reserved characters', () => {
    const appImage = '/opt/a b"c\\d$e`f'
    const { item, files } = harness({
      platform: 'linux',
      env: { APPIMAGE: appImage, XDG_CONFIG_HOME: '/cfg' },
      isPackaged: true,
      execPath: '/tmp/unused'
    })
    item.setStartAtLogin(true)
    expect(files.get(desktopPath('/cfg'))).toContain('Exec="/opt/a b\\"c\\\\d\\$e\\`f" --hidden')
  })

  it('on linux, an unpackaged launch puts appPath before --hidden and quotes spaces', () => {
    const configHome = '/home/tester/.config'
    const appPath = '/home/tester/Web Dev/kleron'
    const execPath = '/usr/bin/electron'
    const { item, files } = harness({
      platform: 'linux',
      env: { XDG_CONFIG_HOME: configHome },
      execPath,
      appPath,
      isPackaged: false,
      homedir: '/home/tester'
    })

    const state = item.setStartAtLogin(true)
    const exec = `Exec=${execPath} "${appPath}" --hidden`
    expect(files.get(desktopPath(configHome))).toContain(exec)
    expect(state.hint).toBe(`exec-once = ${execPath} "${appPath}" --hidden`)
  })

  it('on linux, turning start-at-login off removes the autostart file', () => {
    const configHome = '/cfg'
    const { item, files } = harness({
      platform: 'linux',
      env: { XDG_CONFIG_HOME: configHome, APPIMAGE: '/opt/Kleron.AppImage' },
      isPackaged: true
    })
    item.setStartAtLogin(true)
    item.setStartAtLogin(false)
    expect(files.has(desktopPath(configHome))).toBe(false)
    const state: StartAtLoginState = item.getStartAtLogin()
    expect(state.enabled).toBe(false)
    expect(state.method).toBe('xdg-autostart')
    expect(state.hint).toBe('exec-once = /opt/Kleron.AppImage --hidden')
  })

  it('on linux, a desktop that runs autostart itself gets no compositor hint', () => {
    const { item, run } = harness({
      platform: 'linux',
      env: { APPIMAGE: '/opt/Kleron.AppImage', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' },
      isPackaged: true
    })
    expect(item.setStartAtLogin(true).hint).toBeUndefined()
    expect(run).not.toHaveBeenCalled()
  })

  it('on linux, a session running xdg-desktop-autostart.target (uwsm) gets no hint, probed once', () => {
    const { item, run } = harness({
      platform: 'linux',
      env: { APPIMAGE: '/opt/Kleron.AppImage', XDG_CURRENT_DESKTOP: 'Hyprland' },
      isPackaged: true
    })
    run.mockImplementation(() => '')
    expect(item.setStartAtLogin(true).hint).toBeUndefined()
    expect(item.getStartAtLogin().hint).toBeUndefined()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith('systemctl', [
      '--user',
      'is-active',
      '--quiet',
      'xdg-desktop-autostart.target'
    ])
  })

  it('on linux, an entry pointing at a replaced AppImage reads stale until rewritten', () => {
    const configHome = '/cfg'
    const file = desktopPath(configHome)
    const env: NodeJS.ProcessEnv = {
      APPIMAGE: '/home/tester/Kleron-0.1.0.AppImage',
      XDG_CONFIG_HOME: configHome
    }
    const { item, files } = harness({ platform: 'linux', env, isPackaged: true })
    item.setStartAtLogin(true)
    expect(item.getStartAtLogin().stale).toBeUndefined()

    env.APPIMAGE = '/home/tester/Kleron-0.2.0.AppImage'
    expect(item.getStartAtLogin()).toMatchObject({ enabled: true, stale: true })

    const state = item.setStartAtLogin(true)
    expect(state.stale).toBeUndefined()
    expect(files.get(file)).toContain('Exec=/home/tester/Kleron-0.2.0.AppImage --hidden')
  })

  it('on linux without XDG_CONFIG_HOME, the autostart file is under ~/.config', () => {
    const { item, files } = harness({
      platform: 'linux',
      env: { APPIMAGE: '/opt/Kleron.AppImage' },
      homedir: '/home/tester',
      isPackaged: true
    })
    item.setStartAtLogin(true)
    expect(files.has(desktopPath('/home/tester/.config'))).toBe(true)
  })

  it('on darwin, sets a login item with no args and reads wasOpenedAtLogin', () => {
    const { item, setLoginItemSettings, getLoginItemSettings, setWasOpenedAtLogin } = harness({
      platform: 'darwin',
      argv: ['--hidden']
    })

    expect(item.setStartAtLogin(true)).toEqual({ enabled: true, method: 'login-item' })
    expect(setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true })
    expect(setLoginItemSettings.mock.calls[0]?.[0]).not.toHaveProperty('args')

    setWasOpenedAtLogin(false)
    expect(item.startedAtLogin()).toBe(false)
    setWasOpenedAtLogin(true)
    expect(item.startedAtLogin()).toBe(true)
    for (const call of getLoginItemSettings.mock.calls) {
      expect(call).toEqual([])
    }
  })

  it('on windows, keeps the login item when the Run key contains the exe and --hidden', () => {
    const exe = 'C:\\Program Files\\Kleron\\Kleron.exe'
    const { item, setLoginItemSettings, run } = harness({
      platform: 'win32',
      execPath: exe,
      isPackaged: true
    })
    run.mockImplementation((command: string) => {
      if (command === 'reg') {
        return `HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\n    electron.app.Electron    REG_SZ    ${exe} --hidden\n`
      }
      throw new Error(`unexpected ${command}`)
    })

    expect(item.setStartAtLogin(true)).toEqual({ enabled: true, method: 'login-item' })
    expect(setLoginItemSettings).toHaveBeenCalledTimes(1)
    expect(setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, args: ['--hidden'] })
    expect(run).toHaveBeenCalledWith('reg', [
      'query',
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
    ])
    expect(run.mock.calls.map((call) => call[0])).toEqual(['reg'])

    run.mockClear()
    expect(item.getStartAtLogin()).toEqual({ enabled: true, method: 'login-item' })
    expect(run).not.toHaveBeenCalled()
  })

  it('on windows, undoes the login item and registers a logon task when --hidden did not stick', () => {
    const exe = 'C:\\Program Files\\Kleron\\Kleron.exe'
    const { item, setLoginItemSettings, run, warn } = harness({
      platform: 'win32',
      execPath: exe,
      isPackaged: true
    })
    run.mockImplementation((command: string) => {
      if (command === 'reg') return `    electron.app.Electron    REG_SZ    ${exe}\n`
      if (command === 'powershell.exe') return ''
      throw new Error(`unexpected ${command}`)
    })

    expect(item.setStartAtLogin(true)).toEqual({ enabled: true, method: 'task-scheduler' })
    expect(setLoginItemSettings).toHaveBeenNthCalledWith(1, {
      openAtLogin: true,
      args: ['--hidden']
    })
    expect(setLoginItemSettings).toHaveBeenNthCalledWith(2, {
      openAtLogin: false,
      args: ['--hidden']
    })
    expect(warn).toHaveBeenCalled()

    const psCall = run.mock.calls.find((call) => call[0] === 'powershell.exe')
    expect(psCall?.[1]).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      expect.any(String)
    ])
    const script = decodePowerShell(psCall?.[1] ?? [])
    expect(script).toContain('Register-ScheduledTask')
    expect(script).toContain('--hidden')
    expect(script).toContain(exe)
    expect(script).toContain("-Execute 'C:\\Program Files\\Kleron\\Kleron.exe'")
    expect(script).toContain("-Argument '--hidden'")
  })

  it('on windows, falls back to Task Scheduler when reg query throws', () => {
    const { item, run } = harness({
      platform: 'win32',
      execPath: 'C:\\Kleron\\Kleron.exe',
      isPackaged: true
    })
    run.mockImplementation((command: string) => {
      if (command === 'reg') throw new Error('reg failed')
      if (command === 'powershell.exe') return ''
      throw new Error(`unexpected ${command}`)
    })
    expect(item.setStartAtLogin(true).method).toBe('task-scheduler')
    const script = decodePowerShell(
      run.mock.calls.find((call) => call[0] === 'powershell.exe')?.[1] ?? []
    )
    expect(script).toContain('Register-ScheduledTask')
  })

  it('on windows, reports a Task Scheduler task when the login item is off', () => {
    const { item, run } = harness({ platform: 'win32' })
    run.mockImplementation((command: string) => {
      if (command === 'schtasks') return 'Kleron (login)'
      throw new Error(command)
    })
    expect(item.getStartAtLogin()).toEqual({ enabled: true, method: 'task-scheduler' })
    expect(run).toHaveBeenCalledWith('schtasks', ['/Query', '/TN', 'Kleron (login)'])
  })

  it('on windows, reports disabled when neither the login item nor the task exists', () => {
    const { item, run } = harness({ platform: 'win32' })
    run.mockImplementation(() => {
      throw new Error('not found')
    })
    expect(item.getStartAtLogin()).toEqual({ enabled: false, method: null })
  })

  it.each(['linux', 'win32'] as const)(
    'on %s, startedAtLogin is true only when argv contains --hidden',
    (platform) => {
      const launched = harness({ platform, argv: ['/usr/bin/kleron', '--hidden'] })
      const normal = harness({ platform, argv: ['/usr/bin/kleron'] })
      expect(launched.item.startedAtLogin()).toBe(true)
      expect(normal.item.startedAtLogin()).toBe(false)
    }
  )

  it('on an unsupported platform, setStartAtLogin reports disabled and warns', () => {
    const { item, warn } = harness({ platform: 'freebsd' })
    expect(item.setStartAtLogin(true)).toEqual({ enabled: false, method: null })
    expect(item.getStartAtLogin()).toEqual({ enabled: false, method: null })
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
