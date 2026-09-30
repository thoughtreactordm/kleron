// @vitest-environment node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  isReadableWithinRoot,
  isRealPathWithinRoot,
  isWithinProjectRoot,
  realpathOrAncestor
} from '../pathConfinement'

describe('isRealPathWithinRoot', () => {
  let base: string
  let root: string
  let outside: string

  beforeAll(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-confine-'))
    root = path.join(base, 'project')
    outside = path.join(base, 'outside')
    fs.mkdirSync(path.join(root, 'src'), { recursive: true })
    fs.mkdirSync(outside)
    // A junction needs no privilege on Windows; elsewhere this is a plain symlink.
    fs.symlinkSync(outside, path.join(root, 'escape'), 'junction')
    fs.symlinkSync(path.join(root, 'src'), path.join(base, 'alias'), 'junction')
  })

  afterAll(() => {
    fs.rmSync(path.join(root, 'escape'), { force: true, recursive: false })
    fs.rmSync(path.join(base, 'alias'), { force: true, recursive: false })
    fs.rmSync(base, { recursive: true, force: true })
  })

  it('refuses a path through a link whose target is outside the root', () => {
    expect(isWithinProjectRoot(root, 'escape/new.txt')).toBe(true)
    expect(isRealPathWithinRoot(root, 'escape/new.txt')).toBe(false)
  })

  it('allows a file that does not exist yet under the root', () => {
    expect(isRealPathWithinRoot(root, 'src/deep/new.ts')).toBe(true)
  })

  it('accepts an alias that resolves inside the root', () => {
    const viaAlias = path.join(base, 'alias', 'file.ts')
    expect(isWithinProjectRoot(root, viaAlias)).toBe(false)
    expect(isRealPathWithinRoot(root, viaAlias)).toBe(true)
  })

  it('refuses a plain escape', () => {
    expect(isRealPathWithinRoot(root, '../outside/x')).toBe(false)
  })

  it('follows a dangling directory link to where a write would land', () => {
    // mkdir -p through `pending` would create `outside/pending-target`.
    const link = path.join(root, 'pending')
    fs.symlinkSync(path.join(outside, 'pending-target'), link, 'junction')
    try {
      expect(isRealPathWithinRoot(root, 'pending/new.txt')).toBe(false)
    } finally {
      fs.rmSync(link, { force: true })
    }
  })

  it('follows a dangling file symlink to where a write would land', (ctx) => {
    const link = path.join(root, 'dangle.txt')
    try {
      fs.symlinkSync(path.join(outside, 'created.txt'), link, 'file')
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
      ctx.skip()
    }
    try {
      expect(isRealPathWithinRoot(root, 'dangle.txt')).toBe(false)
    } finally {
      fs.rmSync(link, { force: true })
    }
  })

  it('treats a link loop as outside', () => {
    const a = path.join(root, 'loop-a')
    const b = path.join(root, 'loop-b')
    fs.symlinkSync(b, a, 'junction')
    fs.symlinkSync(a, b, 'junction')
    try {
      expect(realpathOrAncestor(path.join(a, 'x.txt'))).toBeNull()
      expect(isRealPathWithinRoot(root, 'loop-a/x.txt')).toBe(false)
    } finally {
      fs.rmSync(a, { force: true })
      fs.rmSync(b, { force: true })
    }
  })

  it('allows a read through an outward link, logging it once per path', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    try {
      expect(isReadableWithinRoot(root, 'escape/x.txt')).toBe(true)
      expect(isReadableWithinRoot(root, 'escape/x.txt')).toBe(true)
      expect(isReadableWithinRoot(root, 'src/a.ts')).toBe(true)
      expect(isReadableWithinRoot(root, '../outside/x.txt')).toBe(false)
      expect(info).toHaveBeenCalledTimes(1)
      expect(info.mock.calls[0][0]).toMatch(/^\[delegate-confine\] read through a link/)
    } finally {
      info.mockRestore()
    }
  })

  it('re-appends the missing tail to the nearest real ancestor', () => {
    expect(realpathOrAncestor(path.join(root, 'escape', 'a', 'b.txt'))).toBe(
      path.join(fs.realpathSync.native(outside), 'a', 'b.txt')
    )
  })
})

describe('isWithinProjectRoot', () => {
  // Platform-neutral: `path.resolve` gives `C:\project` on win32 and
  // `/project` on posix, so these assertions hold in CI on either OS.
  const root = path.resolve('/project')
  const outside = path.resolve('/elsewhere')

  it('allows a relative child path', () => {
    expect(isWithinProjectRoot(root, 'src/x')).toBe(true)
  })

  it.each(['.', ''])('treats %p as the root itself', (candidate) => {
    expect(isWithinProjectRoot(root, candidate)).toBe(true)
  })

  it('refuses a bare ..', () => {
    expect(isWithinProjectRoot(root, '..')).toBe(false)
  })

  it('refuses a relative path that escapes the root', () => {
    expect(isWithinProjectRoot(root, '../sibling')).toBe(false)
  })

  it('refuses an absolute path outside the root', () => {
    expect(isWithinProjectRoot(root, outside)).toBe(false)
  })

  it('allows an absolute path inside the root', () => {
    expect(isWithinProjectRoot(root, path.join(root, 'src'))).toBe(true)
  })

  it.runIf(process.platform === 'win32')(
    'allows a case-differing absolute path inside the root on win32',
    () => {
      expect(isWithinProjectRoot(root, path.join(root.toUpperCase(), 'src'))).toBe(true)
    }
  )
})
