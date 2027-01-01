import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createRequire } from 'node:module'
import type { ArtifactVersionContent, ArtifactVersionRef } from '../../shared/artifacts'
import type {
  HubSpaceSources,
  HubVaultFileContent,
  HubVaultFileEntry,
  HubVaultSnapshot,
  HubVaultSubdir,
  HubVaultWikiEntry
} from '../../shared/hubVault'
import { WIKI_DIR, type WikiDoc, type WikiDocCreate, type WikiDocUpdate } from '../../shared/wiki'
import { ArtifactStoreService, parseVersionRef } from './artifacts/ArtifactStoreService'
import { WikiService } from './WikiService'
import { broadcast } from './windowBroadcast'

export const HUB_VAULT_CHANGED_CHANNEL = 'hubVault:changed'

const MAX_FILE_DEPTH = 6
const MAX_TEXT_PREVIEW_BYTES = 512 * 1024
const MAX_IMAGE_PREVIEW_BYTES = 4 * 1024 * 1024
const MAX_INLINE_THUMB_BYTES = 64 * 1024
const THUMB_MAX_DIM = 64
const MAX_THUMB_CACHE = 200

const nodeRequire = createRequire(import.meta.url)

function tryElectronNativeImage(): {
  createFromPath: (p: string) => {
    isEmpty: () => boolean
    getSize: () => { width: number; height: number }
    resize: (opts: { width?: number; height?: number }) => { toDataURL: () => string }
    toDataURL: () => string
  }
} | null {
  try {
    const electron = nodeRequire('electron') as {
      nativeImage?: {
        createFromPath: (p: string) => {
          isEmpty: () => boolean
          getSize: () => { width: number; height: number }
          resize: (opts: { width?: number; height?: number }) => { toDataURL: () => string }
          toDataURL: () => string
        }
      }
    }
    return electron?.nativeImage ?? null
  } catch {
    // Non-Electron runtime (e.g. Vitest unit tests): fall back to inline data URLs for small images.
    return null
  }
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
}

function defaultHubVaultRoot(): string {
  return path.join(os.homedir(), '.kleron', 'hub')
}

function toPosix(rel: string): string {
  return rel.split(path.sep).join('/')
}

function snippetFromBody(body: string): string {
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/^#+\s*/, '').trim()
    if (line) return line.slice(0, 140)
  }
  return ''
}

function looksBinary(buf: Buffer): boolean {
  const sample = Math.min(buf.length, 4096)
  for (let i = 0; i < sample; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

function uniqueDestPath(dir: string, fileName: string): string {
  const safeBase = path.basename(fileName).replace(/[\\/]/g, '_') || 'file'
  const ext = path.extname(safeBase)
  const stem = ext ? safeBase.slice(0, -ext.length) : safeBase
  let candidate = path.join(dir, safeBase)
  let n = 2
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem} (${n})${ext}`)
    n++
  }
  return candidate
}

/**
 * Global Hub vault (`~/.kleron/hub/`) holding Hub-scoped loose/tmp files (`files/`),
 * notes/wiki docs (`wiki/`), and artifacts (`artifacts/`). Reuses `WikiService` and
 * `ArtifactStoreService` directly rather than standing up parallel storage formats.
 */
export class HubVaultService {
  rootDir: string
  filesDir: string
  wikiDir: string
  artifactsDir: string
  readonly wiki: WikiService
  readonly artifacts: ArtifactStoreService
  private readonly thumbCache = new Map<string, string | null>()

  private buildThumbnail(
    fullPath: string,
    ext: string,
    mime: string,
    stat: fs.Stats
  ): string | undefined {
    const key = `${fullPath}:${stat.mtimeMs}:${stat.size}`
    if (this.thumbCache.has(key)) return this.thumbCache.get(key) ?? undefined

    let url: string | null = null
    try {
      if (ext === '.svg') {
        if (stat.size <= MAX_INLINE_THUMB_BYTES) {
          url = `data:${mime};base64,${fs.readFileSync(fullPath).toString('base64')}`
        }
      } else if (stat.size <= MAX_IMAGE_PREVIEW_BYTES) {
        const nativeImage = tryElectronNativeImage()
        if (nativeImage) {
          const img = nativeImage.createFromPath(fullPath)
          if (!img.isEmpty()) {
            const { width, height } = img.getSize()
            const resized =
              width > THUMB_MAX_DIM || height > THUMB_MAX_DIM
                ? width >= height
                  ? img.resize({ width: THUMB_MAX_DIM })
                  : img.resize({ height: THUMB_MAX_DIM })
                : img
            url = resized.toDataURL()
          }
        } else if (stat.size <= MAX_INLINE_THUMB_BYTES) {
          url = `data:${mime};base64,${fs.readFileSync(fullPath).toString('base64')}`
        }
      }
    } catch {
      // Unreadable or corrupt image file; fall back to generic image icon in the UI.
      url = null
    }

    if (this.thumbCache.size >= MAX_THUMB_CACHE) {
      const oldest = this.thumbCache.keys().next().value
      if (oldest) this.thumbCache.delete(oldest)
    }
    this.thumbCache.set(key, url)
    return url ?? undefined
  }

  constructor(rootDir: string = defaultHubVaultRoot()) {
    this.rootDir = path.resolve(rootDir)
    this.filesDir = path.join(this.rootDir, 'files')
    this.wikiDir = path.join(this.rootDir, 'wiki')
    this.artifactsDir = path.join(this.rootDir, 'artifacts')
    this.wiki = new WikiService(() => this.wikiDir, '')
    this.artifacts = new ArtifactStoreService(() => this.artifactsDir, { directRoot: true })
  }

  /** Re-point the vault root (for tests so they never touch real `~/.kleron/hub`). */
  setRoot(rootDir: string = defaultHubVaultRoot()): void {
    this.rootDir = path.resolve(rootDir)
    this.filesDir = path.join(this.rootDir, 'files')
    this.wikiDir = path.join(this.rootDir, 'wiki')
    this.artifactsDir = path.join(this.rootDir, 'artifacts')
  }

  dirFor(subdir: HubVaultSubdir = 'root'): string {
    switch (subdir) {
      case 'files':
        return this.filesDir
      case 'wiki':
        return this.wikiDir
      case 'artifacts':
        return this.artifactsDir
      default:
        return this.rootDir
    }
  }

  ensureDirs(): void {
    fs.mkdirSync(this.filesDir, { recursive: true })
    fs.mkdirSync(this.wikiDir, { recursive: true })
    fs.mkdirSync(this.artifactsDir, { recursive: true })
  }

  notifyChanged(): void {
    broadcast(HUB_VAULT_CHANGED_CHANNEL)
  }

  resolveFilePath(relPath: string): string {
    const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!cleaned) throw new Error('File path must not be empty')
    const base = path.resolve(this.filesDir)
    const target = path.resolve(base, cleaned)
    if (target !== base && !target.startsWith(base + path.sep)) {
      throw new Error('File path escapes Hub files directory')
    }
    if (target === base) throw new Error('File path must point to a file')
    return target
  }

  listFiles(): HubVaultFileEntry[] {
    if (!fs.existsSync(this.filesDir)) return []
    const entries: HubVaultFileEntry[] = []
    const walk = (dir: string, depth: number): void => {
      if (depth > MAX_FILE_DEPTH) return
      let items: fs.Dirent[]
      try {
        items = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        // Directory removed mid-walk or unreadable; skip it.
        return
      }
      for (const item of items) {
        if (item.name.startsWith('.')) continue
        const fullPath = path.join(dir, item.name)
        if (item.isDirectory()) {
          walk(fullPath, depth + 1)
        } else if (item.isFile()) {
          try {
            const stat = fs.statSync(fullPath)
            const relPath = toPosix(path.relative(this.filesDir, fullPath))
            const ext = path.extname(item.name).toLowerCase()
            const mimeType = IMAGE_MIME_BY_EXT[ext]
            const thumbnailUrl = mimeType
              ? this.buildThumbnail(fullPath, ext, mimeType, stat)
              : undefined
            entries.push({
              relPath,
              fullPath,
              name: item.name,
              size: stat.size,
              mtimeMs: stat.mtimeMs,
              ...(mimeType ? { mimeType } : {}),
              ...(thumbnailUrl ? { thumbnailUrl } : {})
            })
          } catch {
            // File disappeared between readdir and stat; skip it.
          }
        }
      }
    }
    walk(this.filesDir, 0)
    entries.sort((a, b) => b.mtimeMs - a.mtimeMs)
    return entries
  }

  readFile(relPath: string): HubVaultFileContent | null {
    const fullPath = this.resolveFilePath(relPath)
    if (!fs.existsSync(fullPath)) return null
    const stat = fs.statSync(fullPath)
    if (!stat.isFile()) return null

    const ext = path.extname(fullPath).toLowerCase()
    const imageMime = IMAGE_MIME_BY_EXT[ext]
    const normRel = toPosix(path.relative(this.filesDir, fullPath))
    const base: HubVaultFileContent = {
      relPath: normRel,
      fullPath,
      name: path.basename(fullPath),
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      binary: false
    }

    if (imageMime && ext !== '.svg') {
      base.binary = true
      base.mimeType = imageMime
      if (stat.size <= MAX_IMAGE_PREVIEW_BYTES) {
        const bytes = fs.readFileSync(fullPath)
        base.dataUrl = `data:${imageMime};base64,${bytes.toString('base64')}`
      }
      return base
    }

    const readSize = Math.min(stat.size, MAX_TEXT_PREVIEW_BYTES)
    const fd = fs.openSync(fullPath, 'r')
    const buf = Buffer.alloc(readSize)
    try {
      fs.readSync(fd, buf, 0, readSize, 0)
    } finally {
      fs.closeSync(fd)
    }

    if (looksBinary(buf)) {
      base.binary = true
      return base
    }

    base.content = buf.toString('utf8')
    if (stat.size > MAX_TEXT_PREVIEW_BYTES) base.truncated = true
    if (imageMime) base.mimeType = imageMime
    return base
  }

  writeFile(relPath: string, content: string): HubVaultFileEntry {
    const fullPath = this.resolveFilePath(relPath)
    fs.mkdirSync(path.dirname(fullPath), { recursive: true })
    fs.writeFileSync(fullPath, content, 'utf8')
    const stat = fs.statSync(fullPath)
    const entry: HubVaultFileEntry = {
      relPath: toPosix(path.relative(this.filesDir, fullPath)),
      fullPath,
      name: path.basename(fullPath),
      size: stat.size,
      mtimeMs: stat.mtimeMs
    }
    this.notifyChanged()
    return entry
  }

  importFiles(sourcePaths: string[]): HubVaultFileEntry[] {
    fs.mkdirSync(this.filesDir, { recursive: true })
    const imported: HubVaultFileEntry[] = []
    for (const raw of sourcePaths) {
      if (!raw) continue
      const src = path.resolve(raw)
      if (!fs.existsSync(src)) continue
      const stat = fs.statSync(src)
      if (!stat.isFile()) continue
      // Avoid duplicating a file already sitting inside Hub files.
      const base = path.resolve(this.filesDir)
      if (src.startsWith(base + path.sep)) {
        imported.push({
          relPath: toPosix(path.relative(this.filesDir, src)),
          fullPath: src,
          name: path.basename(src),
          size: stat.size,
          mtimeMs: stat.mtimeMs
        })
        continue
      }
      const dest = uniqueDestPath(this.filesDir, path.basename(src))
      fs.copyFileSync(src, dest)
      const destStat = fs.statSync(dest)
      imported.push({
        relPath: toPosix(path.relative(this.filesDir, dest)),
        fullPath: dest,
        name: path.basename(dest),
        size: destStat.size,
        mtimeMs: destStat.mtimeMs
      })
    }
    if (imported.length > 0) this.notifyChanged()
    return imported
  }

  deleteFile(relPath: string): boolean {
    const fullPath = this.resolveFilePath(relPath)
    if (!fs.existsSync(fullPath)) return false
    fs.unlinkSync(fullPath)
    this.notifyChanged()
    return true
  }

  async listWiki(): Promise<HubVaultWikiEntry[]> {
    const docs = await this.wiki.list()
    return docs.map((doc) => ({
      name: doc.name,
      title: doc.title,
      filePath: path.join(this.wikiDir, ...doc.name.split('/')) + '.md',
      updated: doc.updated,
      snippet: snippetFromBody(doc.body)
    }))
  }

  async readWiki(name: string): Promise<WikiDoc | null> {
    return this.wiki.read(name)
  }

  async createWiki(input: WikiDocCreate): Promise<WikiDoc> {
    const doc = await this.wiki.create(input)
    this.notifyChanged()
    return doc
  }

  async updateWiki(name: string, patch: WikiDocUpdate): Promise<WikiDoc> {
    const doc = await this.wiki.update(name, patch)
    this.notifyChanged()
    return doc
  }

  async deleteWiki(name: string): Promise<boolean> {
    const removed = await this.wiki.delete(name)
    if (removed) this.notifyChanged()
    return removed
  }

  readArtifact(id: string, ref: ArtifactVersionRef = 'latest'): ArtifactVersionContent | null {
    const parsed = parseVersionRef(typeof ref === 'number' ? `v${ref}` : ref)
    return this.artifacts.readVersion(id, parsed ?? 'latest')
  }

  artifactVersionPath(id: string, ref: ArtifactVersionRef = 'latest'): string | null {
    const meta = this.artifacts.get(id)
    if (!meta) return null
    const parsed = parseVersionRef(typeof ref === 'number' ? `v${ref}` : ref)
    const version = this.artifacts.resolveVersion(meta, parsed ?? 'latest')
    if (!version) return null
    return path.join(this.artifacts.artifactDir(id), path.basename(version.file))
  }

  deleteArtifact(id: string): boolean {
    const removed = this.artifacts.delete(id)
    if (removed) this.notifyChanged()
    return removed
  }

  async snapshot(): Promise<HubVaultSnapshot> {
    const [files, wiki] = await Promise.all([
      Promise.resolve(this.listFiles()),
      // Uninitialized wiki dir returns an empty list rather than failing the whole snapshot.
      this.listWiki().catch(() => [] as HubVaultWikiEntry[])
    ])
    let artifacts = [] as HubVaultSnapshot['artifacts']
    try {
      artifacts = this.artifacts.list()
    } catch {
      // Uninitialized artifacts dir returns empty list.
    }
    return {
      rootDir: this.rootDir,
      filesDir: this.filesDir,
      wikiDir: this.wikiDir,
      artifactsDir: this.artifactsDir,
      files,
      wiki,
      artifacts
    }
  }

  /**
   * Lists a Space's wiki docs and artifacts on demand for the Hub AttachPicker
   * scope switcher without mutating any active-space singletons.
   */
  async listSpaceSources(spacePath: string): Promise<HubSpaceSources> {
    const wikiSvc = new WikiService(() => spacePath)
    const artifactSvc = new ArtifactStoreService(() => spacePath)
    const [wikiRes, artifactRes] = await Promise.allSettled([
      wikiSvc.list(),
      Promise.resolve(artifactSvc.list())
    ])
    const wiki =
      wikiRes.status === 'fulfilled'
        ? wikiRes.value.map((doc) => ({
            name: doc.name,
            title: doc.title,
            filePath: path.join(spacePath, WIKI_DIR, ...doc.name.split('/')) + '.md'
          }))
        : []
    const artifacts = artifactRes.status === 'fulfilled' ? artifactRes.value : []
    return { spacePath, wiki, artifacts }
  }

  spaceArtifactVersionPath(
    spacePath: string,
    id: string,
    ref: ArtifactVersionRef = 'latest'
  ): string | null {
    const store = new ArtifactStoreService(() => spacePath)
    const meta = store.get(id)
    if (!meta) return null
    const parsed = parseVersionRef(typeof ref === 'number' ? `v${ref}` : ref)
    const version = store.resolveVersion(meta, parsed ?? 'latest')
    if (!version) return null
    return path.join(store.artifactDir(id), path.basename(version.file))
  }
}

export const hubVaultService = new HubVaultService()
