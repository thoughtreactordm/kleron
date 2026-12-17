import { describe, expect, it } from 'vitest'
import { spawn, type ChildProcess } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  clearExecutableCache,
  resolvePosixExecutable,
  wellKnownExecutableDirs
} from '../executable'
import { killProcessGroup } from '../processTree'

const isWindows = process.platform === 'win32'

describe('wellKnownExecutableDirs interop', () => {
  it('probes the chocolatey home only on Windows', () => {
    const dirs = wellKnownExecutableDirs('muse')
    expect(dirs.includes('C:\\ProgramData\\chocolatey\\bin')).toBe(isWindows)
  })

  it('includes the per-user ~/.local/bin on every platform', () => {
    const home = os.homedir()
    if (!home) return
    expect(wellKnownExecutableDirs('muse')).toContain(path.join(home, '.local', 'bin'))
  })

  it('stays empty for commands with no known home', () => {
    expect(wellKnownExecutableDirs('claude')).toEqual([])
  })
})

describe('resolvePosixExecutable interop', () => {
  function withTempBin(executable: boolean, run: (dir: string) => void): void {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-interop-'))
    try {
      const file = path.join(dir, 'fake-muse')
      fs.writeFileSync(file, '#!/bin/sh\necho hi\n')
      if (!isWindows) fs.chmodSync(file, executable ? 0o755 : 0o644)
      clearExecutableCache()
      run(dir)
    } finally {
      clearExecutableCache()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  it('finds an executable file in an extra dir', () => {
    withTempBin(true, (dir) => {
      expect(resolvePosixExecutable('fake-muse', { extraDirs: [dir], pathEnv: '' })).toBe(
        path.join(dir, 'fake-muse')
      )
    })
  })

  it.skipIf(isWindows)('rejects a non-executable file on POSIX', () => {
    withTempBin(false, (dir) => {
      expect(resolvePosixExecutable('fake-muse', { extraDirs: [dir], pathEnv: '' })).toBeNull()
    })
  })
})

describe('killProcessGroup on POSIX', () => {
  it.skipIf(isWindows)('signals the whole detached group, grandchild included', async () => {
    const script =
      "const {spawn}=require('child_process');" +
      "const c=spawn('sleep',['30'],{stdio:'ignore'});" +
      'process.stdout.write(String(c.pid));' +
      'setInterval(()=>{},1000);'
    const child: ChildProcess = spawn(process.execPath, ['-e', script], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    try {
      const grandchildPid = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no grandchild pid in 5s')), 5_000)
        child.stdout?.on('data', (chunk: Buffer) => {
          clearTimeout(timer)
          resolve(Number(chunk.toString().trim()))
        })
        child.on('error', reject)
      })
      expect(grandchildPid).toBeGreaterThan(0)
      const childExited = new Promise<void>((resolve) => child.on('exit', () => resolve()))
      killProcessGroup(child, 'SIGTERM')
      await childExited
      // The grandchild shared the process group, so the group signal must
      // have reached it too — poll until the pid is gone (ESRCH).
      const deadline = Date.now() + 5_000
      let alive = true
      while (Date.now() < deadline) {
        try {
          process.kill(grandchildPid, 0)
        } catch {
          alive = false
          break
        }
        await new Promise((r) => setTimeout(r, 50))
      }
      expect(alive).toBe(false)
    } finally {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
      } catch {
        // group already gone
      }
    }
  })
})
