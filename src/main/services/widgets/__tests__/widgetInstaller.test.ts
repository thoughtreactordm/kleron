import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as zlib from 'zlib'
import { extractZipSafe, installWidget, validateWidgetGitUrl } from '../widgetInstaller'

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>()
  return { ...actual, rmSync: vi.fn(actual.rmSync) }
})

interface ZipEntrySpec {
  name: string
  content?: Buffer | string
  deflate?: boolean
  unixMode?: number
}

/**
 * Minimal deterministic PKZIP builder for unit tests (supports stored, deflate,
 * and custom Unix file mode bits so symlink/zip-slip tests are self-contained).
 */
function buildZip(entries: ZipEntrySpec[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const raw =
      entry.content === undefined
        ? Buffer.alloc(0)
        : typeof entry.content === 'string'
          ? Buffer.from(entry.content, 'utf8')
          : entry.content
    const useDeflate = entry.deflate === true
    const data = useDeflate ? zlib.deflateRawSync(raw) : raw
    const method = useDeflate ? 8 : 0
    const crc = crc32(raw)
    const extAttr = (((entry.unixMode ?? 0o100644) & 0xffff) << 16) >>> 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)

    localParts.push(local, nameBuf, data)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE((3 << 8) | 20, 4) // version made by: Unix
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0, 8)
    cd.writeUInt16LE(method, 10)
    cd.writeUInt16LE(0, 12)
    cd.writeUInt16LE(0, 14)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(data.length, 20)
    cd.writeUInt32LE(raw.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt16LE(0, 30)
    cd.writeUInt16LE(0, 32)
    cd.writeUInt16LE(0, 34)
    cd.writeUInt16LE(0, 36)
    cd.writeUInt32LE(extAttr, 38)
    cd.writeUInt32LE(offset, 42)

    centralParts.push(cd, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function validManifest(
  id: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    apiVersion: 3,
    id,
    name: `Widget ${id}`,
    author: 'Test Author',
    type: 'rich',
    icon: 'i-tabler-box',
    surfaces: ['panel'],
    panel: { title: `Widget ${id}` },
    trigger: {},
    ...overrides
  }
}

function writeWidgetSourceDir(
  dir: string,
  id: string,
  overrides: Record<string, unknown> = {}
): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(validManifest(id, overrides)))
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Widget</title>')
}

describe('widgetInstaller (WS55-5)', () => {
  let tmpRoot: string
  let targetRoot: string

  beforeEach(() => {
    tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-installer-test-')))
    targetRoot = path.join(tmpRoot, 'widgets')
    fs.mkdirSync(targetRoot, { recursive: true })
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('installs a valid local folder and strips .git and unreferenced node_modules', async () => {
    const src = path.join(tmpRoot, 'src-folder')
    writeWidgetSourceDir(src, 'hello-widget')
    fs.mkdirSync(path.join(src, '.git'), { recursive: true })
    fs.writeFileSync(path.join(src, '.git', 'HEAD'), 'ref: refs/heads/main')
    fs.mkdirSync(path.join(src, 'node_modules', 'unused'), { recursive: true })
    fs.writeFileSync(path.join(src, 'node_modules', 'unused', 'index.js'), 'module.exports = 1')

    const result = await installWidget({ source: 'folder', pathOrUrl: src }, { targetRoot })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.id).toBe('hello-widget')
    expect(result.overwritten).toBe(false)

    const installedDir = path.join(targetRoot, 'hello-widget')
    expect(fs.existsSync(path.join(installedDir, 'manifest.json'))).toBe(true)
    expect(fs.existsSync(path.join(installedDir, 'index.html'))).toBe(true)
    expect(fs.existsSync(path.join(installedDir, '.git'))).toBe(false)
    expect(fs.existsSync(path.join(installedDir, 'node_modules'))).toBe(false)
    expect(fs.readdirSync(targetRoot)).toEqual(['hello-widget'])
  })

  it('installs a valid flat .zip archive (stored and deflated entries)', async () => {
    const zipPath = path.join(tmpRoot, 'flat.zip')
    fs.writeFileSync(
      zipPath,
      buildZip([
        {
          name: 'manifest.json',
          content: JSON.stringify(validManifest('zip-flat')),
          deflate: true
        },
        { name: 'index.html', content: '<h1>Flat Zip</h1>', deflate: false },
        { name: 'assets/app.js', content: 'console.log("ok")', deflate: true }
      ])
    )

    const result = await installWidget({ source: 'zip', pathOrUrl: zipPath }, { targetRoot })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.id).toBe('zip-flat')
    expect(fs.readFileSync(path.join(targetRoot, 'zip-flat', 'index.html'), 'utf-8')).toBe(
      '<h1>Flat Zip</h1>'
    )
    expect(fs.readFileSync(path.join(targetRoot, 'zip-flat', 'assets', 'app.js'), 'utf-8')).toBe(
      'console.log("ok")'
    )
  })

  it('installs a valid .zip archive with a single top-level wrapper folder and ignores __MACOSX', async () => {
    const zipPath = path.join(tmpRoot, 'nested.zip')
    fs.writeFileSync(
      zipPath,
      buildZip([
        { name: '__MACOSX/._manifest.json', content: 'mac-junk' },
        { name: 'my-widget-main/', unixMode: 0o040755 },
        {
          name: 'my-widget-main/manifest.json',
          content: JSON.stringify(validManifest('zip-nested')),
          deflate: true
        },
        { name: 'my-widget-main/index.html', content: '<h1>Nested</h1>', deflate: true }
      ])
    )

    const result = await installWidget({ source: 'zip', pathOrUrl: zipPath }, { targetRoot })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.id).toBe('zip-nested')
    expect(fs.existsSync(path.join(targetRoot, 'zip-nested', 'manifest.json'))).toBe(true)
    expect(fs.existsSync(path.join(targetRoot, 'zip-nested', '__MACOSX'))).toBe(false)
  })

  it('rejects zip-slip traversal, absolute paths, and symlink entries in .zip archives', async () => {
    const traversalZip = path.join(tmpRoot, 'traversal.zip')
    fs.writeFileSync(
      traversalZip,
      buildZip([
        { name: '../escaped.txt', content: 'pwned' },
        { name: 'manifest.json', content: JSON.stringify(validManifest('bad-zip')) },
        { name: 'index.html', content: '<h1>hi</h1>' }
      ])
    )
    const r1 = await installWidget({ source: 'zip', pathOrUrl: traversalZip }, { targetRoot })
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.error).toMatch(/traversal|\.\./i)
    expect(fs.existsSync(path.join(tmpRoot, 'escaped.txt'))).toBe(false)
    expect(fs.readdirSync(targetRoot)).toEqual([])

    const absZip = path.join(tmpRoot, 'abs.zip')
    fs.writeFileSync(absZip, buildZip([{ name: '/etc/passwd', content: 'nope' }]))
    const r2 = await installWidget({ source: 'zip', pathOrUrl: absZip }, { targetRoot })
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.error).toMatch(/absolute/i)

    const symlinkZip = path.join(tmpRoot, 'symlink.zip')
    fs.writeFileSync(
      symlinkZip,
      buildZip([
        { name: 'manifest.json', content: JSON.stringify(validManifest('sym-zip')) },
        { name: 'index.html', content: '/etc/passwd', unixMode: 0o120777 }
      ])
    )
    const r3 = await installWidget({ source: 'zip', pathOrUrl: symlinkZip }, { targetRoot })
    expect(r3.ok).toBe(false)
    if (!r3.ok) expect(r3.error).toMatch(/symlink/i)
    expect(fs.readdirSync(targetRoot)).toEqual([])
  })

  it('enforces entry count and total extracted byte caps on .zip archives', () => {
    const zipPath = path.join(tmpRoot, 'capped.zip')
    fs.writeFileSync(
      zipPath,
      buildZip([
        { name: 'a.txt', content: '1234567890' },
        { name: 'b.txt', content: '1234567890' },
        { name: 'c.txt', content: '1234567890' }
      ])
    )
    const dest = path.join(tmpRoot, 'extract-cap')
    expect(() => extractZipSafe(zipPath, dest, { maxEntries: 2 })).toThrow(/too many entries/i)
    expect(() => extractZipSafe(zipPath, dest, { maxTotalBytes: 15 })).toThrow(
      /maximum extracted size/i
    )
  })

  it('cleans up staging and leaves no target folder when manifest or entry validation fails', async () => {
    const badManifestDir = path.join(tmpRoot, 'bad-manifest')
    fs.mkdirSync(badManifestDir, { recursive: true })
    fs.writeFileSync(path.join(badManifestDir, 'manifest.json'), '{not-json')

    const r1 = await installWidget({ source: 'folder', pathOrUrl: badManifestDir }, { targetRoot })
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.error).toMatch(/valid JSON/i)
    expect(fs.readdirSync(targetRoot)).toEqual([])

    const missingEntryDir = path.join(tmpRoot, 'missing-entry')
    fs.mkdirSync(missingEntryDir, { recursive: true })
    fs.writeFileSync(
      path.join(missingEntryDir, 'manifest.json'),
      JSON.stringify(validManifest('no-entry', { entry: 'dist/app.html' }))
    )
    const r2 = await installWidget({ source: 'folder', pathOrUrl: missingEntryDir }, { targetRoot })
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.error).toMatch(/not found/i)
    expect(fs.readdirSync(targetRoot)).toEqual([])
  })

  it('rejects built-in widget ID collisions and project-reserved IDs outright', async () => {
    const builtinDir = path.join(tmpRoot, 'builtin-collision')
    writeWidgetSourceDir(builtinDir, 'clock')

    const r1 = await installWidget({ source: 'folder', pathOrUrl: builtinDir }, { targetRoot })
    expect(r1.ok).toBe(false)
    if (!r1.ok) {
      expect(r1.conflict).toBeFalsy()
      expect(r1.error).toMatch(/built-in/i)
    }
    expect(fs.existsSync(path.join(targetRoot, 'clock'))).toBe(false)

    const projDir = path.join(tmpRoot, 'proj-reserved')
    writeWidgetSourceDir(projDir, 'custom--deadbeef')
    const r2 = await installWidget({ source: 'folder', pathOrUrl: projDir }, { targetRoot })
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.error).toMatch(/reserved for project widgets/i)
  })

  it('guards against overwrite by default and preserves existing data/ when overwrite is confirmed', async () => {
    const v1 = path.join(tmpRoot, 'v1')
    writeWidgetSourceDir(v1, 'notes-widget', { name: 'Notes v1' })
    fs.writeFileSync(path.join(v1, 'index.html'), '<h1>v1</h1>')

    const first = await installWidget({ source: 'folder', pathOrUrl: v1 }, { targetRoot })
    expect(first.ok).toBe(true)

    // Simulate user data written inside the widget's data/ jail.
    const dataDir = path.join(targetRoot, 'notes-widget', 'data')
    fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(path.join(dataDir, 'user.json'), '{"saved":true}')

    const v2 = path.join(tmpRoot, 'v2')
    writeWidgetSourceDir(v2, 'notes-widget', { name: 'Notes v2' })
    fs.writeFileSync(path.join(v2, 'index.html'), '<h1>v2</h1>')

    const conflict = await installWidget({ source: 'folder', pathOrUrl: v2 }, { targetRoot })
    expect(conflict.ok).toBe(false)
    if (!conflict.ok) {
      expect(conflict.conflict).toBe(true)
      if (conflict.conflict) {
        expect(conflict.id).toBe('notes-widget')
        expect(conflict.existingName).toBe('Notes v1')
        expect(conflict.name).toBe('Notes v2')
      }
    }
    expect(fs.readFileSync(path.join(targetRoot, 'notes-widget', 'index.html'), 'utf-8')).toBe(
      '<h1>v1</h1>'
    )

    const updated = await installWidget(
      { source: 'folder', pathOrUrl: v2, overwrite: true },
      { targetRoot }
    )
    expect(updated.ok).toBe(true)
    if (updated.ok) expect(updated.overwritten).toBe(true)
    expect(fs.readFileSync(path.join(targetRoot, 'notes-widget', 'index.html'), 'utf-8')).toBe(
      '<h1>v2</h1>'
    )
    expect(
      fs.readFileSync(path.join(targetRoot, 'notes-widget', 'data', 'user.json'), 'utf-8')
    ).toBe('{"saved":true}')
    expect(fs.readdirSync(targetRoot)).toEqual(['notes-widget'])
  })

  it('keeps the new version and its data/ when the old version cannot be removed', async () => {
    const v1 = path.join(tmpRoot, 'v1')
    writeWidgetSourceDir(v1, 'notes-widget', { name: 'Notes v1' })
    await installWidget({ source: 'folder', pathOrUrl: v1 }, { targetRoot })
    const dataFile = path.join(targetRoot, 'notes-widget', 'data', 'user.json')
    fs.mkdirSync(path.dirname(dataFile), { recursive: true })
    fs.writeFileSync(dataFile, '{"saved":true}')

    const v2 = path.join(tmpRoot, 'v2')
    writeWidgetSourceDir(v2, 'notes-widget', { name: 'Notes v2' })
    fs.writeFileSync(path.join(v2, 'index.html'), '<h1>v2</h1>')

    const { rmSync } = await vi.importActual<typeof import('fs')>('fs')
    vi.mocked(fs.rmSync).mockImplementation((target, options) => {
      if (String(target).includes('.kleron-backup-')) throw new Error('EBUSY')
      rmSync(target, options)
    })
    try {
      const updated = await installWidget(
        { source: 'folder', pathOrUrl: v2, overwrite: true },
        { targetRoot }
      )
      expect(updated.ok).toBe(true)
    } finally {
      vi.mocked(fs.rmSync).mockImplementation(rmSync)
    }
    expect(fs.readFileSync(dataFile, 'utf-8')).toBe('{"saved":true}')
    expect(fs.readFileSync(path.join(targetRoot, 'notes-widget', 'index.html'), 'utf-8')).toBe(
      '<h1>v2</h1>'
    )
  })

  it('validates git URLs strictly and strips .git metadata on clone install', async () => {
    expect(validateWidgetGitUrl('https://github.com/acme/my-widget.git').ok).toBe(true)
    expect(validateWidgetGitUrl('ssh://git@github.com/acme/my-widget.git').ok).toBe(true)
    expect(validateWidgetGitUrl('git@github.com:acme/my-widget.git').ok).toBe(true)

    expect(validateWidgetGitUrl('file:///tmp/repo').ok).toBe(false)
    expect(validateWidgetGitUrl('http://example.com/repo.git').ok).toBe(false)
    expect(validateWidgetGitUrl('git://example.com/repo.git').ok).toBe(false)
    expect(validateWidgetGitUrl('--upload-pack=evil').ok).toBe(false)
    expect(validateWidgetGitUrl('https://github.com/acme/repo.git --evil').ok).toBe(false)
    expect(validateWidgetGitUrl('/local/path').ok).toBe(false)

    // Rejects invalid URL before ever invoking gitClone.
    let cloneCalled = false
    const bad = await installWidget(
      { source: 'git', pathOrUrl: 'file:///tmp/evil' },
      {
        targetRoot,
        gitClone: async () => {
          cloneCalled = true
        }
      }
    )
    expect(bad.ok).toBe(false)
    expect(cloneCalled).toBe(false)

    const ok = await installWidget(
      { source: 'git', pathOrUrl: 'https://github.com/acme/git-widget.git' },
      {
        targetRoot,
        gitClone: async (_url, destDir) => {
          writeWidgetSourceDir(destDir, 'git-widget')
          fs.mkdirSync(path.join(destDir, '.git'), { recursive: true })
          fs.writeFileSync(path.join(destDir, '.git', 'config'), '[core]')
        }
      }
    )
    expect(ok.ok).toBe(true)
    expect(fs.existsSync(path.join(targetRoot, 'git-widget', 'manifest.json'))).toBe(true)
    expect(fs.existsSync(path.join(targetRoot, 'git-widget', '.git'))).toBe(false)
  })
})
