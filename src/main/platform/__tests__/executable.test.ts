import { describe, expect, it, beforeEach, vi } from 'vitest'
import path from 'path'
import os from 'os'
import fs from 'fs'
import { execFileSync } from 'child_process'
import {
  createDirLister,
  resolveExecutable,
  resolveWindowsExecutable,
  resolvePosixExecutable,
  canRunExecutable,
  clearExecutableCache,
  resolveSpawnTarget,
  wellKnownExecutableDirs
} from '../executable'

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>()
  return {
    ...actual,
    execFileSync: vi.fn((file: string, args?: readonly string[], options?: object) =>
      actual.execFileSync(file, args, options)
    )
  }
})

const mockedExec = vi.mocked(execFileSync)

describe('platform/executable', () => {
  beforeEach(() => {
    clearExecutableCache()
    mockedExec.mockClear()
  })

  it('returns null for empty or whitespace-only commands', () => {
    expect(resolveExecutable('')).toBeNull()
    expect(resolveExecutable('   ')).toBeNull()
    expect(resolveWindowsExecutable('')).toBeNull()
    expect(resolvePosixExecutable('')).toBeNull()
  })

  it('finds the same Windows executable with a directory lister, and only stats likely files', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-win-empty-'))
    const tools = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-win-tools-'))
    fs.writeFileSync(path.join(tools, 'Gopls.EXE'), 'fake binary')
    const stat = vi.spyOn(fs, 'statSync')
    try {
      const options = {
        pathEnv: [path.join(empty, 'gone'), empty, tools].join(path.delimiter),
        pathExt: '.COM;.EXE;.BAT;.CMD',
        noCache: true
      }
      const dirLister = createDirLister()
      expect(resolveWindowsExecutable('zls', { ...options, dirLister })).toBeNull()
      expect(stat).not.toHaveBeenCalled()
      // Whether the lowercase name opens depends on the file system, and the lister must not.
      expect(resolveWindowsExecutable('gopls', { ...options, dirLister })).toBe(
        resolveWindowsExecutable('gopls', options)
      )
    } finally {
      stat.mockRestore()
      fs.rmSync(empty, { recursive: true, force: true })
      fs.rmSync(tools, { recursive: true, force: true })
    }
  })

  it('resolves Windows executables across platforms using pathEnv and pathExt fixtures', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-win-test-'))
    const batFile = path.join(tmpDir, 'mockcli.bat')
    const exeFile = path.join(tmpDir, 'mockservice.exe')

    fs.writeFileSync(batFile, '@echo off\r\necho bat\r\n')
    fs.writeFileSync(exeFile, 'fake binary')

    try {
      const resolvedBat = resolveWindowsExecutable('mockcli', {
        pathEnv: tmpDir,
        pathExt: '.COM;.EXE;.BAT;.CMD'
      })
      expect(resolvedBat).toBeTruthy()
      expect(path.resolve(resolvedBat!)).toBe(path.resolve(batFile))

      const resolvedExe = resolveWindowsExecutable('mockservice.exe', {
        pathEnv: tmpDir
      })
      expect(resolvedExe).toBeTruthy()
      expect(path.resolve(resolvedExe!)).toBe(path.resolve(exeFile))

      const directWithoutExt = path.join(tmpDir, 'mockservice')
      const resolvedDirect = resolveWindowsExecutable(directWithoutExt, {
        pathExt: '.EXE;.BAT'
      })
      expect(resolvedDirect).toBeTruthy()
      expect(path.resolve(resolvedDirect!)).toBe(path.resolve(exeFile))
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('resolves POSIX executables across platforms using pathEnv fixtures', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-posix-test-'))
    const scriptFile = path.join(tmpDir, 'mockposix')
    fs.writeFileSync(scriptFile, '#!/bin/sh\necho posix\n', { mode: 0o755 })

    try {
      const resolvedDirect = resolvePosixExecutable(scriptFile)
      expect(resolvedDirect).toBeTruthy()
      expect(path.resolve(resolvedDirect!)).toBe(path.resolve(scriptFile))

      const resolvedFromPath = resolvePosixExecutable('mockposix', {
        pathEnv: tmpDir
      })
      expect(resolvedFromPath).toBeTruthy()
      expect(path.resolve(resolvedFromPath!)).toBe(path.resolve(scriptFile))
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('probes extraDirs before searching PATH', () => {
    const extraDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-extra-'))
    const pathDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-path-'))

    const isWin = process.platform === 'win32'
    const fileName = isWin ? 'shadowed.exe' : 'shadowed'

    const extraTarget = path.join(extraDir, fileName)
    const pathTarget = path.join(pathDir, fileName)

    fs.writeFileSync(extraTarget, 'extra-version', { mode: 0o755 })
    fs.writeFileSync(pathTarget, 'path-version', { mode: 0o755 })

    try {
      const resolved = resolveExecutable('shadowed', {
        extraDirs: [extraDir],
        pathEnv: pathDir,
        noCache: true
      })
      expect(resolved).toBeTruthy()
      expect(path.resolve(resolved!)).toBe(path.resolve(extraTarget))
    } finally {
      fs.rmSync(extraDir, { recursive: true, force: true })
      fs.rmSync(pathDir, { recursive: true, force: true })
    }
  })

  it('caches resolutions in memory and honors clearExecutableCache', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-cache-test-'))
    const isWin = process.platform === 'win32'
    const fileName = isWin ? 'cached-bin.exe' : 'cached-bin'
    const filePath = path.join(tmpDir, fileName)

    fs.writeFileSync(filePath, 'binary payload', { mode: 0o755 })

    try {
      const first = resolveExecutable('cached-bin', { pathEnv: tmpDir })
      expect(first).toBeTruthy()

      // Under an unchanged PATH the cache answers without re-probing disk.
      fs.rmSync(filePath)
      expect(resolveExecutable('cached-bin', { pathEnv: tmpDir })).toBe(first)

      // Clearing cache causes cache miss and returns null since file is gone
      clearExecutableCache()
      expect(resolveExecutable('cached-bin', { pathEnv: tmpDir })).toBeNull()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  // Regression guard for the discovery failure this subsystem exists to fix: a
  // GUI-launched app inherits a minimal PATH, so an early lookup resolves to
  // null. If that null were cached independently of PATH, enriching the
  // environment later (resolveLoginShellPATH) would never re-probe.
  it('re-probes when PATH changes rather than serving a stale negative', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-path-change-'))
    const isWin = process.platform === 'win32'
    const fileName = isWin ? 'late-bin.exe' : 'late-bin'
    fs.writeFileSync(path.join(tmpDir, fileName), 'binary payload', { mode: 0o755 })

    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-empty-'))
    const originalPath = process.env.PATH

    try {
      // Minimal environment: not found, and that null gets cached.
      process.env.PATH = emptyDir
      expect(resolveExecutable('late-bin')).toBeNull()

      // Enriched environment: must resolve, not replay the cached null.
      process.env.PATH = tmpDir
      const resolved = resolveExecutable('late-bin')
      expect(resolved).toBeTruthy()
      expect(path.resolve(resolved!)).toBe(path.resolve(path.join(tmpDir, fileName)))
    } finally {
      process.env.PATH = originalPath
      fs.rmSync(tmpDir, { recursive: true, force: true })
      fs.rmSync(emptyDir, { recursive: true, force: true })
    }
  })

  it('returns the path of a symlinked command, not its target', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-symlink-test-'))
    const isWin = process.platform === 'win32'
    const targetName = isWin ? 'real-target.exe' : 'real-target'
    const symlinkName = isWin ? 'symlink-bin.exe' : 'symlink-bin'

    const targetFile = path.join(tmpDir, targetName)
    const symlinkFile = path.join(tmpDir, symlinkName)

    fs.writeFileSync(targetFile, 'binary target', { mode: 0o755 })

    let symlinkCreated = false
    try {
      fs.symlinkSync(targetFile, symlinkFile)
      symlinkCreated = true
    } catch {
      // Symlinks may require SeCreateSymbolicLinkPrivilege on Windows without Dev Mode
    }

    try {
      if (symlinkCreated) {
        const normal = resolveExecutable('symlink-bin', { pathEnv: tmpDir, noCache: true })
        expect(normal).toBeTruthy()
        expect(path.resolve(normal!)).toBe(path.resolve(symlinkFile))
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('returns null for non-existent commands', () => {
    const nonexistent = resolveExecutable('definitely-nonexistent-command-xyz-987')
    expect(nonexistent).toBeNull()
  })

  it('unwraps npm .cmd shims into node + script on Windows, passes through elsewhere', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-shim-test-'))
    const scriptRel = path.join('node_modules', '@openai', 'codex', 'bin', 'codex.js')
    const shim = path.join(tmpDir, 'codex.cmd')
    fs.mkdirSync(path.dirname(path.join(tmpDir, scriptRel)), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, scriptRel), '')
    fs.writeFileSync(
      shim,
      `@ECHO off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n`
    )
    fs.writeFileSync(path.join(tmpDir, 'node.exe'), '')

    try {
      const args = ['exec', '-c', 'model_reasoning_effort="high"', '-']
      const target = resolveSpawnTarget(shim, args)
      if (process.platform === 'win32') {
        expect(target.command).toBe(path.join(tmpDir, 'node.exe'))
        expect(target.args).toEqual([path.join(tmpDir, scriptRel), ...args])
      } else {
        expect(target).toEqual({ command: shim, args })
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('prefers a PATHEXT match over an extensionless npm POSIX script', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-pathext-test-'))
    fs.writeFileSync(path.join(tmpDir, 'mocknpmcli'), '#!/bin/sh\n')
    fs.writeFileSync(path.join(tmpDir, 'mocknpmcli.cmd'), '@echo off\r\n')

    try {
      const resolved = resolveWindowsExecutable('mocknpmcli', {
        pathEnv: tmpDir,
        pathExt: '.COM;.EXE;.BAT;.CMD'
      })
      expect(path.resolve(resolved!)).toBe(path.resolve(path.join(tmpDir, 'mocknpmcli.cmd')))
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("unwraps Cursor's agent.cmd into the latest version's node + index.js on Windows", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-cursor-test-'))
    const shim = path.join(tmpDir, 'agent.cmd')
    fs.writeFileSync(
      shim,
      `@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%\\cursor-agent.ps1" %*\r\n`
    )
    const versions = ['2026.9.2-aaaaaaa', '2026.09.23-01-02-03-bbbbbbb', '2026.09.23-ccccccc']
    for (const v of versions) {
      const versionDir = path.join(tmpDir, 'versions', v)
      fs.mkdirSync(versionDir, { recursive: true })
      fs.writeFileSync(path.join(versionDir, 'node.exe'), '')
      fs.writeFileSync(path.join(versionDir, 'index.js'), '')
    }
    // A newer version missing its payload (mid-update) must be skipped.
    fs.mkdirSync(path.join(tmpDir, 'versions', '2026.10.01-ddddddd'), { recursive: true })

    try {
      const args = ['-p', 'say "hi"', '--output-format', 'stream-json']
      const target = resolveSpawnTarget(shim, args)
      if (process.platform === 'win32') {
        const latest = path.join(tmpDir, 'versions', '2026.09.23-01-02-03-bbbbbbb')
        expect(target.command).toBe(path.join(latest, 'node.exe'))
        expect(target.args).toEqual([path.join(latest, 'index.js'), ...args])
      } else {
        expect(target).toEqual({ command: shim, args })
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("unwraps a PowerShell-launcher cmd shim (Muse's muse.cmd) on Windows", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-ps1-test-'))
    const shim = path.join(tmpDir, 'muse.cmd')
    fs.writeFileSync(
      shim,
      '@echo off\r\nsetlocal\r\n"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0.muse-launcher.ps1" %*\r\nexit /b %ERRORLEVEL%\r\n'
    )
    fs.writeFileSync(path.join(tmpDir, '.muse-launcher.ps1'), '')

    try {
      const args = ['acp']
      const target = resolveSpawnTarget(shim, args)
      if (process.platform === 'win32') {
        expect(target.command.toLowerCase()).toMatch(/powershell(\.exe)?$/)
        expect(target.args).toEqual([
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(tmpDir, '.muse-launcher.ps1'),
          ...args
        ])
      } else {
        expect(target).toEqual({ command: shim, args })
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('lists Muse install dirs from the environment, and none for other commands', () => {
    const prev = {
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      APPDATA: process.env.APPDATA,
      USERPROFILE: process.env.USERPROFILE
    }
    process.env.LOCALAPPDATA = 'C:\\Users\\test\\AppData\\Local'
    process.env.APPDATA = 'C:\\Users\\test\\AppData\\Roaming'
    process.env.USERPROFILE = 'C:\\Users\\test'
    try {
      const dirs = wellKnownExecutableDirs('muse')
      // path.join expectations (not literals) so this passes on POSIX too,
      // where joining a Windows-style base yields mixed separators.
      expect(dirs).toContain(path.join('C:\\Users\\test\\AppData\\Local', 'Programs', 'muse'))
      expect(dirs).toContain(path.join('C:\\Users\\test\\AppData\\Roaming', 'npm'))
      expect(dirs).toContain(path.join('C:\\Users\\test', 'scoop', 'shims'))
      expect(dirs).toContain(path.join(os.homedir(), '.local', 'bin'))
      // The chocolatey home is Windows-only and must not be probed on POSIX.
      expect(dirs.includes('C:\\ProgramData\\chocolatey\\bin')).toBe(process.platform === 'win32')
      expect(wellKnownExecutableDirs('claude')).toEqual([])
    } finally {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })

  it('resolves standard host OS binaries when running in native environment', () => {
    if (process.platform === 'win32') {
      const cmdPath = resolveWindowsExecutable('cmd')
      expect(cmdPath).toBeTruthy()
      expect(cmdPath?.toLowerCase()).toContain('cmd.exe')
      expect(fs.existsSync(cmdPath!)).toBe(true)

      const powershellPath = resolveWindowsExecutable('powershell')
      expect(powershellPath).toBeTruthy()
      expect(powershellPath?.toLowerCase()).toContain('powershell.exe')
      expect(fs.existsSync(powershellPath!)).toBe(true)
    } else {
      const shPath = resolvePosixExecutable('sh')
      expect(shPath).toBeTruthy()
      expect(fs.existsSync(shPath!)).toBe(true)
    }
  })

  it('canRunExecutable returns true for working binaries and false for non-existent ones', () => {
    if (process.platform === 'win32') {
      expect(canRunExecutable('cmd.exe', ['/c', 'exit 0'])).toBe(true)
      expect(canRunExecutable('nonexistent-binary-123.exe')).toBe(false)
    } else {
      expect(canRunExecutable('sh', ['-c', 'exit 0'])).toBe(true)
      expect(canRunExecutable('nonexistent-binary-123')).toBe(false)
    }
  })

  it('does not invoke where.exe when binary is found via PATH on win32', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-where-test-'))
    const toolExe = path.join(tmpDir, 'tool.exe')
    fs.writeFileSync(toolExe, 'binary payload')

    mockedExec.mockClear()

    try {
      const resolved = resolveWindowsExecutable('tool', {
        pathEnv: tmpDir,
        pathExt: '.EXE;.CMD',
        noCache: true
      })
      expect(resolved).toBeTruthy()
      expect(path.resolve(resolved!)).toBe(path.resolve(toolExe))

      if (process.platform === 'win32') {
        const nativeResolved = resolveExecutable('tool', {
          pathEnv: tmpDir,
          pathExt: '.EXE;.CMD',
          noCache: true
        })
        expect(nativeResolved).toBeTruthy()
        expect(path.resolve(nativeResolved!)).toBe(path.resolve(toolExe))
      }

      const whereCalls = mockedExec.mock.calls.filter(([file]) => file === 'where.exe')
      expect(whereCalls.length).toBe(0)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('scans the process PATH before where.exe when no pathEnv is given', () => {
    // Without pathEnv, where.exe is allowed as a last resort, so this only
    // passes if the PATH scan runs first and finds the binary.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-where-order-'))
    const toolExe = path.join(tmpDir, 'kleron-order-probe.exe')
    fs.writeFileSync(toolExe, 'binary payload')
    const savedPath = process.env.PATH
    const savedExt = process.env.PATHEXT
    process.env.PATH = tmpDir
    process.env.PATHEXT = '.EXE;.CMD'
    mockedExec.mockClear()

    try {
      const resolved = resolveWindowsExecutable('kleron-order-probe', { noCache: true })
      expect(path.resolve(resolved!)).toBe(path.resolve(toolExe))
      const whereCalls = mockedExec.mock.calls.filter(([file]) => file === 'where.exe')
      expect(whereCalls.length).toBe(0)
    } finally {
      process.env.PATH = savedPath
      if (savedExt === undefined) delete process.env.PATHEXT
      else process.env.PATHEXT = savedExt
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
