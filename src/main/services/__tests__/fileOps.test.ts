import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileOpsService, assertMovable, renameEntry } from '../fileOps'

let tmp: string
let rootA: string
let rootB: string
let outside: string
let trashDir: string
let trashed: string[]
let ops: FileOpsService

function write(abs: string, text = ''): string {
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, text)
  return abs
}

function read(abs: string): string {
  return fs.readFileSync(abs, 'utf8')
}

function stageDirs(): string[] {
  return fs.existsSync(trashDir) ? fs.readdirSync(trashDir) : []
}

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'file-ops-')))
  rootA = path.join(tmp, 'a')
  rootB = path.join(tmp, 'b')
  outside = path.join(tmp, 'outside')
  trashDir = path.join(tmp, 'userData', 'explorer-trash')
  for (const dir of [rootA, rootB, outside]) fs.mkdirSync(dir)
  trashed = []
  ops = new FileOpsService({
    roots: () => [rootA, rootB],
    trashDir,
    trashItem: vi.fn(async (abs: string) => {
      trashed.push(path.basename(abs))
      fs.rmSync(abs, { recursive: true, force: true })
    })
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('move', () => {
  it('moves several sources into a folder, folding a source nested in another', async () => {
    const doc = write(path.join(rootA, 'docs/readme.md'), 'hi')
    write(path.join(rootA, 'lib/util.ts'), 'x')
    const lib = path.join(rootA, 'lib')
    const dest = path.join(rootA, 'dest')
    fs.mkdirSync(dest)

    const result = await ops.move([doc, lib, path.join(lib, 'util.ts')], dest)

    expect(result).toEqual({
      done: [
        { from: doc, to: path.join(dest, 'readme.md') },
        { from: lib, to: path.join(dest, 'lib') }
      ],
      skipped: [],
      conflicts: []
    })
    expect(read(path.join(dest, 'readme.md'))).toBe('hi')
    expect(read(path.join(dest, 'lib/util.ts'))).toBe('x')
    expect(fs.existsSync(doc)).toBe(false)
  })

  it('leaves a source that is already in the target folder alone', async () => {
    const file = write(path.join(rootA, 'f.txt'))
    expect(await ops.move([file], rootA)).toEqual({ done: [], skipped: [], conflicts: [] })
    expect(fs.existsSync(file)).toBe(true)
  })

  it('refuses to move a folder into itself or its own subfolder', async () => {
    const dir = path.join(rootA, 'dir')
    fs.mkdirSync(path.join(dir, 'sub'), { recursive: true })
    await expect(ops.move([dir], dir)).rejects.toThrow(`Can't move "dir" into itself.`)
    await expect(ops.move([dir], path.join(dir, 'sub'))).rejects.toThrow('into itself')
  })

  it('rejects a move to another workspace folder', async () => {
    const file = write(path.join(rootA, 'f.txt'))
    await expect(ops.move([file], rootB)).rejects.toThrow(/another workspace folder.*Copy it/)
    expect(fs.existsSync(file)).toBe(true)
  })

  it('rejects targets and sources outside the workspace, and a workspace folder itself', async () => {
    const file = write(path.join(rootA, 'f.txt'))
    await expect(ops.move([file], outside)).rejects.toThrow('outside the workspace')
    const external = write(path.join(outside, 'x.txt'))
    await expect(ops.move([external], rootA)).rejects.toThrow('outside the workspace')
    await expect(ops.move([rootB], rootA)).rejects.toThrow('is a workspace folder')
  })

  it('refuses a target reached through a symlink that leaves the workspace', async () => {
    const file = write(path.join(rootA, 'f.txt'))
    fs.symlinkSync(outside, path.join(rootA, 'escape'), 'junction')
    await expect(ops.move([file], path.join(rootA, 'escape'))).rejects.toThrow(
      'outside the workspace'
    )
  })
})

describe('collisions', () => {
  let src: string
  let dest: string

  beforeEach(() => {
    src = write(path.join(rootA, 'src/note.md'), 'new')
    dest = path.join(rootA, 'dest')
    write(path.join(dest, 'note.md'), 'old')
  })

  it('fail: lists the clashing names and moves nothing', async () => {
    const other = write(path.join(rootA, 'src/other.md'))
    const result = await ops.move([src, other], dest)
    expect(result).toEqual({ done: [], skipped: [], conflicts: ['note.md'] })
    expect(fs.existsSync(src)).toBe(true)
    expect(fs.existsSync(other)).toBe(true)
  })

  it('fail: two sources with one name clash with each other', async () => {
    const twin = write(path.join(rootA, 'elsewhere/twin.md'))
    const twin2 = write(path.join(rootA, 'src/twin.md'))
    const result = await ops.move([twin, twin2], dest)
    expect(result.conflicts).toEqual(['twin.md'])
  })

  it('keepBoth: uses the fs:duplicate suffix', async () => {
    write(path.join(dest, 'note_001.md'))
    const result = await ops.move([src], dest, { onCollision: 'keepBoth' })
    expect(result.done).toEqual([{ from: src, to: path.join(dest, 'note_002.md') }])
    expect(read(path.join(dest, 'note.md'))).toBe('old')
    expect(read(path.join(dest, 'note_002.md'))).toBe('new')
  })

  it('skip: leaves the source where it is', async () => {
    const result = await ops.move([src], dest, { onCollision: 'skip' })
    expect(result).toEqual({ done: [], skipped: [src], conflicts: [] })
    expect(read(path.join(dest, 'note.md'))).toBe('old')
  })

  it('replace: trashes the existing entry first', async () => {
    const result = await ops.move([src], dest, { onCollision: 'replace' })
    expect(result.done).toHaveLength(1)
    expect(trashed).toEqual(['note.md'])
    expect(read(path.join(dest, 'note.md'))).toBe('new')
  })

  it('replace: refuses to replace an entry with something inside it', async () => {
    const inner = write(path.join(rootA, 'box/box'), 'inner')
    await expect(ops.move([inner], rootA, { onCollision: 'replace' })).rejects.toThrow(
      'with something inside it'
    )
    expect(read(inner)).toBe('inner')
  })
})

/** Whether the temp folder tells `a` from `A`; NTFS and APFS don't by default. */
function tmpIsCaseSensitive(): boolean {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'file-ops-case-'))
  try {
    fs.writeFileSync(path.join(dir, 'probe'), '')
    return !fs.existsSync(path.join(dir, 'PROBE'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

describe('case-only renames', () => {
  // `readme.md` and `README.md` are two entries only on a case-sensitive
  // filesystem, so each scenario runs where it can be set up.
  const caseSensitive = tmpIsCaseSensitive()

  it.runIf(caseSensitive)(
    'treats the same inode under another name as the source, not a clash',
    async () => {
      const src = write(path.join(rootA, 'readme.md'))
      // A hard link stands in for a case-insensitive filesystem's case variant.
      const variant = path.join(rootA, 'README.md')
      fs.linkSync(src, variant)
      await expect(assertMovable(src, variant)).resolves.toBeUndefined()
    }
  )

  it.runIf(caseSensitive)('still rejects a different file under the target name', async () => {
    const src = write(path.join(rootA, 'readme.md'))
    const other = write(path.join(rootA, 'README.md'))
    await expect(assertMovable(src, other)).rejects.toThrow('"README.md" already exists')
  })

  it.runIf(!caseSensitive)('renames to a case variant that already names the source', async () => {
    const src = write(path.join(rootA, 'readme.md'), 'hi')
    const variant = path.join(rootA, 'README.md')
    await expect(assertMovable(src, variant)).resolves.toBeUndefined()
    await renameEntry(src, variant)
    expect(fs.readdirSync(rootA)).toEqual(['README.md'])
    expect(read(variant)).toBe('hi')
  })

  it.runIf(!caseSensitive)('still rejects a case variant that names a different file', async () => {
    write(path.join(rootA, 'readme.md'))
    const src = write(path.join(rootA, 'other.md'))
    await expect(assertMovable(src, path.join(rootA, 'README.md'))).rejects.toThrow(
      '"README.md" already exists'
    )
  })
})

describe('copy', () => {
  it('copies across workspace folders and from outside the workspace', async () => {
    const file = write(path.join(rootA, 'docs/a.md'), 'a')
    const external = write(path.join(outside, 'drop/b.png'), 'png')
    const result = await ops.copy([file, path.join(outside, 'drop')], rootB)
    expect(result.done.map((d) => d.to)).toEqual([
      path.join(rootB, 'a.md'),
      path.join(rootB, 'drop')
    ])
    expect(read(path.join(rootB, 'a.md'))).toBe('a')
    expect(read(path.join(rootB, 'drop/b.png'))).toBe('png')
    expect(fs.existsSync(file)).toBe(true)
    expect(fs.existsSync(external)).toBe(true)
  })

  it('copying into the source folder clashes with itself; keepBoth duplicates it', async () => {
    const file = write(path.join(rootA, 'f.txt'), 'f')
    expect((await ops.copy([file], rootA)).conflicts).toEqual(['f.txt'])
    const result = await ops.copy([file], rootA, { onCollision: 'keepBoth' })
    expect(result.done[0].to).toBe(path.join(rootA, 'f_001.txt'))
    expect((await ops.copy([file], rootA, { onCollision: 'replace' })).skipped).toEqual([file])
    expect(read(file)).toBe('f')
  })

  it('refuses to copy a folder into itself and to copy outside the workspace', async () => {
    const dir = path.join(rootA, 'dir')
    fs.mkdirSync(dir)
    await expect(ops.copy([dir], dir)).rejects.toThrow(`Can't copy "dir" into itself.`)
    await expect(ops.copy([dir], outside)).rejects.toThrow('outside the workspace')
  })
})

describe('staged delete', () => {
  it('stages, then restores to the original paths', async () => {
    const file = write(path.join(rootA, 'docs/a.md'), 'a')
    const dir = path.join(rootB, 'tree')
    write(path.join(dir, 'leaf.txt'), 'leaf')

    const { stageId, paths } = await ops.stageDelete([file, dir])
    expect(paths).toEqual([file, dir])
    expect(fs.existsSync(file)).toBe(false)
    expect(fs.existsSync(dir)).toBe(false)
    expect(stageDirs()).toEqual([stageId])

    expect(await ops.restoreStaged(stageId)).toEqual([file, dir])
    expect(read(file)).toBe('a')
    expect(read(path.join(dir, 'leaf.txt'))).toBe('leaf')
    expect(stageDirs()).toEqual([])
    expect(trashed).toEqual([])
  })

  /** Rename reports two drives, and removing `root` fails after `gone` inside it was removed. */
  function failSourceRemoval(root: string, gone: string): void {
    vi.spyOn(fs.promises, 'rename').mockRejectedValue(
      Object.assign(new Error('cross-device link'), { code: 'EXDEV' })
    )
    const rm = fs.promises.rm.bind(fs.promises)
    vi.spyOn(fs.promises, 'rm').mockImplementation(async (target, options) => {
      if (target !== root) return rm(target, options)
      fs.rmSync(gone)
      throw Object.assign(new Error('locked'), { code: 'EACCES' })
    })
  }

  it('puts back what a cross-drive delete removed before it failed', async () => {
    const dir = path.join(rootA, 'docs')
    const gone = write(path.join(dir, 'a.md'), 'a')
    write(path.join(dir, 'b.md'), 'b')
    failSourceRemoval(dir, gone)

    await expect(ops.stageDelete([dir])).rejects.toThrow('Nothing was deleted.')
    expect(read(gone)).toBe('a')
    expect(read(path.join(dir, 'b.md'))).toBe('b')
    expect(stageDirs()).toEqual([])
  })

  it('keeps the staged copy, and says where, when it cannot be put back', async () => {
    const dir = path.join(rootA, 'docs')
    const gone = write(path.join(dir, 'a.md'), 'a')
    failSourceRemoval(dir, gone)
    const cp = fs.promises.cp.bind(fs.promises)
    vi.spyOn(fs.promises, 'cp').mockImplementation(async (from, to, options) => {
      if (to === dir) throw Object.assign(new Error('read-only'), { code: 'EROFS' })
      return cp(from, to, options)
    })

    await expect(ops.stageDelete([dir])).rejects.toThrow(trashDir)
    const [stage] = stageDirs()
    expect(read(path.join(trashDir, stage, '0', 'docs', 'a.md'))).toBe('a')
  })

  it('restore refuses when an original path is taken again, and changes nothing', async () => {
    const file = write(path.join(rootA, 'a.md'), 'old')
    const { stageId } = await ops.stageDelete([file])
    write(file, 'new')
    await expect(ops.restoreStaged(stageId)).rejects.toThrow(/"a\.md" exists again/)
    expect(read(file)).toBe('new')
    expect(stageDirs()).toEqual([stageId])
  })

  it('restore recreates a missing parent folder', async () => {
    const file = write(path.join(rootA, 'gone/a.md'), 'a')
    const { stageId } = await ops.stageDelete([file])
    fs.rmSync(path.join(rootA, 'gone'), { recursive: true })
    await ops.restoreStaged(stageId)
    expect(read(file)).toBe('a')
  })

  it('flush sends staged entries to the trash under their own names', async () => {
    const a = write(path.join(rootA, 'a.md'))
    const b = write(path.join(rootA, 'sub/a.md'))
    const { stageId } = await ops.stageDelete([a, b])
    await ops.flushStaged(stageId)
    expect(trashed).toEqual(['a.md', 'a.md'])
    expect(stageDirs()).toEqual([])
    await expect(ops.restoreStaged(stageId)).rejects.toThrow('already gone to the trash')
    await expect(ops.flushStaged(stageId)).resolves.toBeUndefined()
  })

  it('rejects a stage id that could escape the holding folder', async () => {
    await expect(ops.flushStaged('../../a')).rejects.toThrow("isn't a staged delete")
    await expect(ops.restoreStaged('..')).rejects.toThrow("isn't a staged delete")
  })

  it('refuses to stage a workspace folder or a path outside the workspace', async () => {
    await expect(ops.stageDelete([rootA])).rejects.toThrow('is a workspace folder')
    const external = write(path.join(outside, 'x'))
    await expect(ops.stageDelete([external])).rejects.toThrow('outside the workspace')
    expect(fs.existsSync(external)).toBe(true)
  })

  it('stages a symlink that points out of the workspace, not its target', async (ctx) => {
    const target = write(path.join(outside, 'real.txt'), 'real')
    const link = path.join(rootA, 'link')
    try {
      fs.symlinkSync(target, link, 'file')
    } catch {
      // Windows without Developer Mode cannot create file symlinks.
      ctx.skip()
    }
    await ops.stageDelete([link])
    expect(fs.existsSync(link)).toBe(false)
    expect(read(target)).toBe('real')
  })

  it("flushAll: 'own' flushes this process's stages; 'orphaned' only dead owners'", async () => {
    const mine = await ops.stageDelete([write(path.join(rootA, 'mine.md'))])
    const deadId = '01ARZ3NDEKTSV4RRFFQ69G5FAV'
    const deadDir = path.join(trashDir, deadId)
    write(path.join(deadDir, '0/dead.md'))
    fs.writeFileSync(
      path.join(deadDir, 'manifest.json'),
      JSON.stringify({ pid: 2 ** 30, entries: [{ origin: '/x/dead.md', staged: '0/dead.md' }] })
    )

    await ops.flushAll('orphaned')
    expect(trashed).toEqual(['dead.md'])
    expect(stageDirs()).toEqual([mine.stageId])

    await ops.flushAll('own')
    expect(trashed).toEqual(['dead.md', 'mine.md'])
    expect(stageDirs()).toEqual([])
  })
})
