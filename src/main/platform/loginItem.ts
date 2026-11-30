/**
 * Start Kleron at login, hidden, so a background run can outlive the UI session.
 * Linux writes an XDG autostart entry. macOS uses a login item, which cannot
 * take arguments. Windows prefers the Run key and falls back to Task Scheduler.
 */
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

export const HIDDEN_FLAG = '--hidden'

export type LoginItemMethod = 'xdg-autostart' | 'login-item' | 'task-scheduler'

export interface StartAtLoginState {
  enabled: boolean
  method: LoginItemMethod | null
  /**
   * Linux only, and only when the session doesn't look like it runs XDG autostart:
   * a compositor config line, e.g. `exec-once = "/path/Kleron.AppImage" --hidden`.
   */
  hint?: string
  /** Linux only: the autostart entry launches something else, e.g. an AppImage a newer version replaced. */
  stale?: boolean
}

export interface LoginItemDeps {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  argv: string[]
  homedir: string
  execPath: string
  isPackaged: boolean
  /** app.getAppPath(), used only when not packaged. */
  appPath: string
  app: {
    setLoginItemSettings(settings: { openAtLogin: boolean; args?: string[] }): void
    getLoginItemSettings(options?: { args?: string[] }): {
      openAtLogin: boolean
      wasOpenedAtLogin?: boolean
    }
  }
  fs: Pick<
    typeof import('fs'),
    'existsSync' | 'readFileSync' | 'mkdirSync' | 'writeFileSync' | 'rmSync'
  >
  /** Runs a command synchronously and returns stdout; throws on non-zero exit. */
  run(command: string, args: string[]): string
  warn(message: string): void
}

export interface LoginItem {
  setStartAtLogin(on: boolean): StartAtLoginState
  getStartAtLogin(): StartAtLoginState
  /** True when this process was launched by the login item. */
  startedAtLogin(): boolean
}

const LOGIN_TASK_NAME = 'Kleron (login)'
const WINDOWS_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'

/**
 * Launcher for Linux autostart and the Windows fallback task. An AppImage's
 * `execPath` points into a temporary mount and must not be persisted.
 */
function launcher(deps: LoginItemDeps): { exe: string; args: string[] } {
  const appImage = deps.env.APPIMAGE
  const exe = typeof appImage === 'string' && appImage.length > 0 ? appImage : deps.execPath
  const args = deps.isPackaged ? [HIDDEN_FLAG] : [deps.appPath, HIDDEN_FLAG]
  return { exe, args }
}

/** Desktop Entry quoting: quote args with whitespace or `"`, and escape `"`, `` ` ``, `$`, `\` inside. */
function quoteDesktopArg(arg: string): string {
  if (!/[\s"]/.test(arg)) return arg
  return `"${arg.replace(/(["\\`$])/g, '\\$1')}"`
}

function execLine(deps: LoginItemDeps): string {
  const { exe, args } = launcher(deps)
  return [exe, ...args].map(quoteDesktopArg).join(' ')
}

function configHome(deps: LoginItemDeps): string {
  const xdg = deps.env.XDG_CONFIG_HOME
  if (typeof xdg === 'string' && xdg.length > 0) return xdg
  return path.join(deps.homedir, '.config')
}

function autostartFile(deps: LoginItemDeps): string {
  return path.join(configHome(deps), 'autostart', 'kleron.desktop')
}

function desktopEntry(exec: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Kleron',
    'Comment=Start Kleron hidden so Familiar can keep running',
    `Exec=${exec}`,
    'NoDisplay=true',
    'X-GNOME-Autostart-enabled=true',
    ''
  ].join('\n')
}

/** Desktops whose session manager runs XDG autostart entries itself. */
const AUTOSTART_DESKTOPS = [
  'gnome',
  'kde',
  'xfce',
  'cinnamon',
  'mate',
  'lxqt',
  'lxde',
  'budgie',
  'pantheon',
  'unity',
  'cosmic',
  'deepin'
]

/**
 * Bare compositors (Hyprland, Sway, ...) skip autostart entries unless a
 * systemd-managed session such as uwsm starts systemd's xdg-autostart generator target.
 */
function sessionRunsAutostart(deps: LoginItemDeps): boolean {
  const desktops = (deps.env.XDG_CURRENT_DESKTOP ?? '').toLowerCase().split(':')
  if (desktops.some((desktop) => AUTOSTART_DESKTOPS.some((name) => desktop.includes(name)))) {
    return true
  }
  try {
    deps.run('systemctl', ['--user', 'is-active', '--quiet', 'xdg-desktop-autostart.target'])
    return true
  } catch {
    // is-active exits non-zero (or systemctl is absent) when no autostart target is running
    return false
  }
}

function psSingleQuoted(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function quoteWindowsArg(arg: string): string {
  if (!/[\s"]/.test(arg)) return arg
  return `"${arg.replace(/"/g, '\\"')}"`
}

function runPowerShell(deps: LoginItemDeps, script: string): string {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return deps.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded])
}

function registerTaskScript(exe: string, args: string[]): string {
  const argument = args.map(quoteWindowsArg).join(' ')
  return [
    `Register-ScheduledTask -TaskName ${psSingleQuoted(LOGIN_TASK_NAME)}`,
    '-Trigger (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME)',
    `-Action (New-ScheduledTaskAction -Execute ${psSingleQuoted(exe)} -Argument ${psSingleQuoted(argument)})`,
    '-Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries)',
    '-Force | Out-Null'
  ].join(' ')
}

export function createLoginItem(deps: LoginItemDeps): LoginItem {
  // The session doesn't change while Kleron runs; probe it once.
  let runsAutostart: boolean | null = null

  const readLinux = (): StartAtLoginState => {
    const file = autostartFile(deps)
    const line = execLine(deps)
    const state: StartAtLoginState = { enabled: deps.fs.existsSync(file), method: 'xdg-autostart' }
    if (state.enabled && deps.fs.readFileSync(file, 'utf8') !== desktopEntry(line)) {
      state.stale = true
    }
    runsAutostart ??= sessionRunsAutostart(deps)
    if (!runsAutostart) state.hint = `exec-once = ${line}`
    return state
  }

  const setLinux = (on: boolean): StartAtLoginState => {
    const file = autostartFile(deps)
    if (on) {
      deps.fs.mkdirSync(path.dirname(file), { recursive: true })
      deps.fs.writeFileSync(file, desktopEntry(execLine(deps)))
    } else {
      deps.fs.rmSync(file, { force: true })
    }
    return readLinux()
  }

  const readDarwin = (): StartAtLoginState => ({
    enabled: deps.app.getLoginItemSettings().openAtLogin,
    method: 'login-item'
  })

  const setDarwin = (on: boolean): StartAtLoginState => {
    // macOS login items cannot take arguments, and openAsHidden is gone.
    deps.app.setLoginItemSettings({ openAtLogin: on })
    return readDarwin()
  }

  // Windows Run-key and Task Scheduler paths are unverified on a real machine
  // (spec-familiar §14.3 "Still to verify").
  const readWindows = (): StartAtLoginState => {
    if (deps.app.getLoginItemSettings({ args: [HIDDEN_FLAG] }).openAtLogin) {
      return { enabled: true, method: 'login-item' }
    }
    try {
      deps.run('schtasks', ['/Query', '/TN', LOGIN_TASK_NAME])
      return { enabled: true, method: 'task-scheduler' }
    } catch {
      // schtasks /Query exits non-zero when the logon task is not registered: not enabled
      return { enabled: false, method: null }
    }
  }

  const setWindows = (on: boolean): StartAtLoginState => {
    if (!on) {
      deps.app.setLoginItemSettings({ openAtLogin: false, args: [HIDDEN_FLAG] })
      try {
        runPowerShell(
          deps,
          `Unregister-ScheduledTask -TaskName ${psSingleQuoted(LOGIN_TASK_NAME)} -Confirm:$false`
        )
      } catch {
        // The task is absent when the Run key was the method that stuck.
      }
      return readWindows()
    }

    const { exe, args } = launcher(deps)
    deps.app.setLoginItemSettings({ openAtLogin: true, args: [HIDDEN_FLAG] })
    let hiddenStuck = false
    try {
      const output = deps.run('reg', ['query', WINDOWS_RUN_KEY])
      hiddenStuck = output
        .split(/\r?\n/)
        .some((line) => line.includes(exe) && line.includes(HIDDEN_FLAG))
    } catch {
      // the Run key is missing or unreadable: the hidden flag did not stick
      hiddenStuck = false
    }
    if (hiddenStuck) return { enabled: true, method: 'login-item' }

    deps.app.setLoginItemSettings({ openAtLogin: false, args: [HIDDEN_FLAG] })
    deps.warn(
      'Windows Run key did not keep --hidden; registering a Task Scheduler logon task instead'
    )
    try {
      runPowerShell(deps, registerTaskScript(exe, args))
    } catch (err) {
      // surfaced: reported through deps.warn
      deps.warn(`Task Scheduler registration failed (${errorText(err)})`)
      return { enabled: false, method: null }
    }
    return { enabled: true, method: 'task-scheduler' }
  }

  return {
    setStartAtLogin(on: boolean): StartAtLoginState {
      if (deps.platform === 'linux') return setLinux(on)
      if (deps.platform === 'darwin') return setDarwin(on)
      if (deps.platform === 'win32') return setWindows(on)
      deps.warn(`start at login is not supported on ${deps.platform}`)
      return { enabled: false, method: null }
    },
    getStartAtLogin(): StartAtLoginState {
      if (deps.platform === 'linux') return readLinux()
      if (deps.platform === 'darwin') return readDarwin()
      if (deps.platform === 'win32') return readWindows()
      return { enabled: false, method: null }
    },
    startedAtLogin(): boolean {
      if (deps.platform === 'darwin') {
        return deps.app.getLoginItemSettings().wasOpenedAtLogin === true
      }
      if (deps.platform === 'linux' || deps.platform === 'win32') {
        return deps.argv.includes(HIDDEN_FLAG)
      }
      return false
    }
  }
}

let defaultLogin: LoginItem | null = null

function sharedLoginItem(): LoginItem {
  if (defaultLogin) return defaultLogin
  // Same constraint as keepAwake: a static electron import here would load
  // Electron for every platform-barrel importer, including electron-free tests.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { app } = require('electron') as typeof import('electron')
  defaultLogin = createLoginItem({
    platform: process.platform,
    env: process.env,
    argv: process.argv,
    homedir: os.homedir(),
    execPath: process.execPath,
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    app,
    fs,
    run: (command, args) => execFileSync(command, args, { encoding: 'utf8', windowsHide: true }),
    warn: (message) => console.warn(`[loginItem] ${message}`)
  })
  return defaultLogin
}

/** Lazily-created default instance wired to Electron `app`, fs, and execFileSync. */
export function setStartAtLogin(on: boolean): StartAtLoginState {
  return sharedLoginItem().setStartAtLogin(on)
}

export function getStartAtLogin(): StartAtLoginState {
  return sharedLoginItem().getStartAtLogin()
}

export function startedAtLogin(): boolean {
  return sharedLoginItem().startedAtLogin()
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
