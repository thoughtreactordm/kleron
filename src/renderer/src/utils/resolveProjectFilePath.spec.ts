import { describe, expect, it, vi } from 'vitest'
import {
  expandUserPath,
  findExistingProjectFile,
  isHomeRelativePath,
  lookupProjectFile,
  normalizeFileIdentity,
  resolveProjectFilePath
} from './resolveProjectFilePath'

describe('resolveProjectFilePath', () => {
  it('resolves project-relative paths', () => {
    expect(resolveProjectFilePath('src/app.ts', '/work/project')).toBe('/work/project/src/app.ts')
    expect(resolveProjectFilePath('./src/app.ts', '/work/project/')).toBe(
      '/work/project/src/app.ts'
    )
  })

  it('preserves absolute paths', () => {
    expect(resolveProjectFilePath('/work/project/src/app.ts', '/work/project')).toBe(
      '/work/project/src/app.ts'
    )
    expect(resolveProjectFilePath('C:\\work\\project\\src\\app.ts', 'C:\\work\\project')).toBe(
      'C:\\work\\project\\src\\app.ts'
    )
  })

  it('gives a Windows absolute path backslashes and an upper-case drive', () => {
    expect(resolveProjectFilePath('c:/work/project/src/app.ts', 'C:\\work\\project')).toBe(
      'C:\\work\\project\\src\\app.ts'
    )
    expect(normalizeFileIdentity('//server/share/a.ts')).toBe('\\\\server\\share\\a.ts')
  })

  it('uses the project platform separator for relative paths', () => {
    expect(resolveProjectFilePath('src/app.ts', 'C:\\work\\project')).toBe(
      'C:\\work\\project\\src\\app.ts'
    )
  })

  it('leaves relative paths unchanged without a project root', () => {
    expect(resolveProjectFilePath('src/app.ts')).toBe('src/app.ts')
  })
})

describe('lookupProjectFile', () => {
  it('reports a path main refused as outside the workspace', async () => {
    window.api.fsExists = vi.fn(async () => ({
      exists: false,
      reason: 'outside-workspace' as const
    }))

    expect(await lookupProjectFile('C:/Users/me/notes.md', ['C:\\work\\project'])).toEqual({
      path: null,
      reason: 'outside-workspace',
      searchedRoots: 0
    })
  })

  it('treats no open workspace as a miss', async () => {
    window.api.fsExists = vi.fn(async () => ({ exists: false, reason: 'no-workspace' as const }))

    expect(await lookupProjectFile('src/app.ts', ['/work/project'])).toEqual({
      path: null,
      reason: 'missing',
      searchedRoots: 1
    })
  })

  it('expands home-relative paths before probing (WS31-9)', async () => {
    const dirs = {
      home: 'C:\\Users\\me',
      appData: 'C:\\Users\\me\\AppData\\Roaming',
      localAppData: 'C:\\Users\\me\\AppData\\Local'
    }
    const getUserDirs = vi.fn(async () => dirs)
    ;(window.api as unknown as { getUserDirs: unknown }).getUserDirs = getUserDirs
    const probed: string[] = []
    window.api.fsExists = vi.fn(async (p: string) => {
      probed.push(p)
      return { exists: false, reason: 'outside-workspace' as const }
    })

    for (const input of [
      '~\\AppData\\Roaming\\Kleron-dev\\settings.json',
      '%APPDATA%\\Kleron-dev\\settings.json'
    ]) {
      expect(await lookupProjectFile(input, ['C:\\work\\project'])).toEqual({
        path: null,
        reason: 'outside-workspace',
        searchedRoots: 0
      })
    }
    // Bare `AppData\…` is ambiguous, so the project candidate is probed
    // first (searchedRoots counts it); only the miss falls back to home.
    expect(
      await lookupProjectFile('AppData\\Roaming\\Kleron-dev\\settings.json', ['C:\\work\\project'])
    ).toEqual({
      path: null,
      reason: 'outside-workspace',
      searchedRoots: 1
    })
    expect(probed).toEqual([
      'C:\\Users\\me\\AppData\\Roaming\\Kleron-dev\\settings.json',
      'C:\\Users\\me\\AppData\\Roaming\\Kleron-dev\\settings.json',
      'C:\\work\\project\\AppData\\Roaming\\Kleron-dev\\settings.json',
      'C:\\Users\\me\\AppData\\Roaming\\Kleron-dev\\settings.json'
    ])
    expect(expandUserPath('~/notes.md', dirs)).toBe('C:\\Users\\me\\notes.md')
    expect(expandUserPath('%LOCALAPPDATA%\\x\\y.txt', dirs)).toBe(
      'C:\\Users\\me\\AppData\\Local\\x\\y.txt'
    )
    expect(isHomeRelativePath('src/app.ts')).toBe(false)
  })

  it('lets an in-project bare AppData folder win over the home expansion', async () => {
    const dirs = {
      home: 'C:\\Users\\me',
      appData: 'C:\\Users\\me\\AppData\\Roaming',
      localAppData: 'C:\\Users\\me\\AppData\\Local'
    }
    const getUserDirs = vi.fn(async () => dirs)
    ;(window.api as unknown as { getUserDirs: unknown }).getUserDirs = getUserDirs
    const probed: string[] = []
    window.api.fsExists = vi.fn(async (p: string) => {
      probed.push(p)
      return { exists: p === 'C:\\work\\project\\AppData\\notes.md' }
    })

    expect(await lookupProjectFile('AppData\\notes.md', ['C:\\work\\project'])).toEqual({
      path: 'C:\\work\\project\\AppData\\notes.md'
    })
    // The home candidate is never probed once the project claim hits.
    expect(probed).toEqual(['C:\\work\\project\\AppData\\notes.md'])
  })

  it('reports a plain miss with the number of roots it tried', async () => {
    window.api.fsExists = vi.fn(async () => ({ exists: false }))

    expect(await lookupProjectFile('src/app.ts', ['/work/worktree', '/work/project'])).toEqual({
      path: null,
      reason: 'missing',
      searchedRoots: 2
    })
    expect(await lookupProjectFile('src/app.ts', [undefined, '/work/project'])).toMatchObject({
      searchedRoots: 1
    })
  })
})

describe('findExistingProjectFile', () => {
  it('returns the hit in the first root (worktree)', async () => {
    const fsExists = vi.fn(async (path: string) => ({
      exists: path === '/work/worktree/src/app.ts'
    }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('src/app.ts', ['/work/worktree', '/work/project'])

    expect(result).toBe('/work/worktree/src/app.ts')
    expect(fsExists).toHaveBeenCalledTimes(1)
    expect(fsExists).toHaveBeenCalledWith('/work/worktree/src/app.ts')
  })

  it('misses in worktree then returns the hit in project root', async () => {
    const fsExists = vi.fn(async (path: string) => ({
      exists: path === '/work/project/src/app.ts'
    }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('src/app.ts', ['/work/worktree', '/work/project'])

    expect(result).toBe('/work/project/src/app.ts')
    expect(fsExists).toHaveBeenCalledTimes(2)
    expect(fsExists).toHaveBeenNthCalledWith(1, '/work/worktree/src/app.ts')
    expect(fsExists).toHaveBeenNthCalledWith(2, '/work/project/src/app.ts')
  })

  it('checks absolute path as-is and ignores roots', async () => {
    const fsExists = vi.fn(async (path: string) => ({ exists: path === '/work/other/file.ts' }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('/work/other/file.ts', [
      '/work/worktree',
      '/work/project'
    ])

    expect(result).toBe('/work/other/file.ts')
    expect(fsExists).toHaveBeenCalledTimes(1)
    expect(fsExists).toHaveBeenCalledWith('/work/other/file.ts')
  })

  it('retries a missing POSIX-rooted path against the roots', async () => {
    const fsExists = vi.fn(async (path: string) => ({
      exists: path === '/work/project/src/app.ts'
    }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('/src/app.ts', ['/work/worktree', '/work/project'])

    expect(result).toBe('/work/project/src/app.ts')
    expect(fsExists).toHaveBeenNthCalledWith(1, '/src/app.ts')
    expect(fsExists).toHaveBeenNthCalledWith(2, '/work/worktree/src/app.ts')
    expect(fsExists).toHaveBeenNthCalledWith(3, '/work/project/src/app.ts')
  })

  it('returns null when a POSIX-rooted path exists nowhere', async () => {
    const fsExists = vi.fn(async () => ({ exists: false }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('/work/other/missing.ts', ['/work/project'])

    expect(result).toBeNull()
    expect(fsExists).toHaveBeenCalledTimes(2)
  })

  it('does not retry a missing Windows drive path against the roots', async () => {
    const fsExists = vi.fn(async () => ({ exists: false }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('C:/other/missing.ts', ['C:\\work\\project'])

    expect(result).toBeNull()
    expect(fsExists).toHaveBeenCalledTimes(1)
    expect(fsExists).toHaveBeenCalledWith('C:\\other\\missing.ts')
  })

  it('returns one spelling for a Windows file however the link wrote it', async () => {
    const fsExists = vi.fn(async (path: string) => ({
      exists: path === 'C:\\work\\project\\src\\app.ts'
    }))
    window.api.fsExists = fsExists

    expect(await findExistingProjectFile('c:/work/project/src/app.ts', [])).toBe(
      'C:\\work\\project\\src\\app.ts'
    )
    expect(await findExistingProjectFile('src/app.ts', ['C:\\work\\project'])).toBe(
      'C:\\work\\project\\src\\app.ts'
    )
  })

  it('keeps searching past a root main refuses as outside the workspace', async () => {
    const fsExists = vi.fn(async (path: string) =>
      path === '/work/worktree/src/app.ts'
        ? { exists: false, reason: 'outside-workspace' as const }
        : { exists: path === '/work/project/src/app.ts' }
    )
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('src/app.ts', ['/work/worktree', '/work/project'])

    expect(result).toBe('/work/project/src/app.ts')
    expect(fsExists).toHaveBeenCalledTimes(2)
    expect(fsExists).toHaveBeenNthCalledWith(1, '/work/worktree/src/app.ts')
    expect(fsExists).toHaveBeenNthCalledWith(2, '/work/project/src/app.ts')
  })

  it('returns null when all roots miss', async () => {
    const fsExists = vi.fn(async () => ({ exists: false }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('src/app.ts', ['/work/worktree', '/work/project'])

    expect(result).toBeNull()
    expect(fsExists).toHaveBeenCalledTimes(2)
  })

  it('skips null, undefined, empty, and duplicate roots', async () => {
    const fsExists = vi.fn(async () => ({ exists: false }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('src/app.ts', [
      '/work/worktree',
      null,
      undefined,
      '',
      '   ',
      '/work/worktree',
      '/work/project',
      '/work/project/'
    ])

    expect(result).toBeNull()
    expect(fsExists).toHaveBeenCalledTimes(2)
    expect(fsExists).toHaveBeenNthCalledWith(1, '/work/worktree/src/app.ts')
    expect(fsExists).toHaveBeenNthCalledWith(2, '/work/project/src/app.ts')
  })

  it('checks the raw path once when there are no usable roots and path is relative', async () => {
    const fsExists = vi.fn(async (path: string) => ({ exists: path === 'src/app.ts' }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('src/app.ts', [null, undefined, '', '   '])

    expect(result).toBe('src/app.ts')
    expect(fsExists).toHaveBeenCalledTimes(1)
    expect(fsExists).toHaveBeenCalledWith('src/app.ts')
  })

  it('checks the raw path once with an empty roots array', async () => {
    const fsExists = vi.fn(async () => ({ exists: false }))
    window.api.fsExists = fsExists

    const result = await findExistingProjectFile('src/app.ts', [])

    expect(result).toBeNull()
    expect(fsExists).toHaveBeenCalledTimes(1)
    expect(fsExists).toHaveBeenCalledWith('src/app.ts')
  })
})

describe('POSIX user dirs (interop)', () => {
  const posixDirs = {
    home: '/home/u',
    appData: '/home/u/.config',
    localAppData: '/home/u/.local/share'
  }

  it('expands ~, $HOME and %APPDATA% spellings with forward slashes', () => {
    expect(expandUserPath('~/notes.md', posixDirs)).toBe('/home/u/notes.md')
    expect(expandUserPath('$HOME/notes.md', posixDirs)).toBe('/home/u/notes.md')
    expect(expandUserPath('%APPDATA%/Kleron/settings.json', posixDirs)).toBe(
      '/home/u/.config/Kleron/settings.json'
    )
    expect(expandUserPath('%LOCALAPPDATA%/x/y.txt', posixDirs)).toBe('/home/u/.local/share/x/y.txt')
  })

  it('lets an in-project bare AppData folder win on POSIX roots too', async () => {
    ;(window.api as unknown as { getUserDirs: unknown }).getUserDirs = vi.fn(async () => posixDirs)
    const probed: string[] = []
    window.api.fsExists = vi.fn(async (p: string) => {
      probed.push(p)
      return { exists: p === '/work/project/AppData/notes.md' }
    })

    expect(await lookupProjectFile('AppData/notes.md', ['/work/project'])).toEqual({
      path: '/work/project/AppData/notes.md'
    })
    expect(probed).toEqual(['/work/project/AppData/notes.md'])
  })

  it('fetches userDirs lazily via async IPC and caches across lookups', async () => {
    const getUserDirs = vi.fn(async () => posixDirs)
    ;(window.api as unknown as { getUserDirs: unknown }).getUserDirs = getUserDirs
    window.api.fsExists = vi.fn(async () => ({
      exists: false,
      reason: 'outside-workspace' as const
    }))

    await lookupProjectFile('~/a.md', ['/work/project'])
    await lookupProjectFile('$HOME/b.md', ['/work/project'])
    expect(getUserDirs).toHaveBeenCalledTimes(1)
  })
})
