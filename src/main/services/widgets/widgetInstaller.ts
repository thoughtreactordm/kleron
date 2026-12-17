// =============================================================================
// widgetInstaller — staged, fail-closed installer for external widgets (WS55-5).
// =============================================================================
// Installs widgets into `~/.kleron/widgets/<id>/` from three sources:
//   1. Local folder
//   2. `.zip` archive (pure Node.js PKZIP parser with strict zip-slip confinement,
//      symlink rejection, entry count cap, and decompressed byte cap)
//   3. Git repository URL (`https://`, `ssh://`, `git@...`, shallow clone via
//      `execFile` with no shell interpolation and `.git` stripped)
//
// Every install stages into a temporary directory first, runs fail-closed
// `validateWidgetManifest` plus confined entry/backend file checks, rejects
// built-in and project-reserved IDs, checks for existing target conflicts,
// and atomically swaps into `~/.kleron/widgets/<id>/` while preserving any
// existing `data/` jail on overwrite. All temporary directories are cleaned up
// in `finally` on both success and failure.
//
// Kept electron-free (accepts `targetRoot`) so it can be unit-tested directly
// in Vitest without an Electron runtime.
// =============================================================================

import { execFile } from '../../platform/process'
import { randomBytes } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as zlib from 'zlib'
import {
  isProjectWidgetId,
  WIDGET_ID_PATTERN,
  type WidgetInstallRequest,
  type WidgetInstallResult,
  type WidgetInstallSource,
  type WidgetManifest
} from '../../../shared/widgets'
import { validateWidgetManifest } from '../../../shared/widgetPolicy'
import { confineRealPath } from './pathConfine'

export const MAX_INSTALL_FILES = 2_000
export const MAX_INSTALL_TOTAL_BYTES = 50 * 1024 * 1024 // 50 MiB
export const MAX_ZIP_FILE_BYTES = 50 * 1024 * 1024 // 50 MiB
export const GIT_CLONE_TIMEOUT_MS = 60_000

const EOCD_SIG = 0x06054b50
const CD_HEADER_SIG = 0x02014b50
const LOCAL_HEADER_SIG = 0x04034b50
const UNIX_FILE_TYPE_MASK = 0o170000
const UNIX_SYMLINK_MODE = 0o120000

const SCP_GIT_URL_PATTERN = /^git@[A-Za-z0-9._-]+:[A-Za-z0-9._/-]+$/

export type GitCloneRunner = (url: string, destDir: string) => Promise<void>

export interface InstallWidgetOptions {
  /** Destination widgets root (defaults to `~/.kleron/widgets`). */
  targetRoot?: string
  /** Optional custom git clone runner (for unit tests). */
  gitClone?: GitCloneRunner
  /** Override file/byte caps (for unit tests). */
  maxFiles?: number
  maxTotalBytes?: number
}

/**
 * Validate a git repository URL for widget installation.
 * Accepts only `https://`, `ssh://`, or SCP-style `git@host:owner/repo`.
 * Rejects `file://`, `http://`, `git://`, local paths, whitespace, control
 * characters, and leading dashes (git option injection).
 */
export function validateWidgetGitUrl(
  raw: unknown
): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Git repository URL is required' }
  }
  const url = raw.trim()
  if (url.startsWith('-')) {
    return { ok: false, error: 'Git repository URL must not start with "-"' }
  }
  if (hasWhitespaceOrControlChars(url)) {
    return {
      ok: false,
      error: 'Git repository URL must not contain whitespace or control characters'
    }
  }

  if (SCP_GIT_URL_PATTERN.test(url)) {
    const colonIdx = url.indexOf(':')
    const repoPath = url.slice(colonIdx + 1)
    if (!repoPath || repoPath.startsWith('/') || repoPath.split('/').includes('..')) {
      return { ok: false, error: 'Git repository URL has an invalid repository path' }
    }
    return { ok: true, url }
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return {
      ok: false,
      error: 'Git repository URL must use https://, ssh://, or git@host:owner/repo format'
    }
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'ssh:') {
    return {
      ok: false,
      error: `Unsupported git URL scheme "${parsed.protocol}". Use https://, ssh://, or git@host:owner/repo`
    }
  }
  if (!parsed.hostname) {
    return { ok: false, error: 'Git repository URL must include a host' }
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    return { ok: false, error: 'Git repository URL must include a repository path' }
  }
  return { ok: true, url }
}

function hasWhitespaceOrControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) return true
  }
  return /\s/.test(value)
}

/**
 * Safely extract a `.zip` archive into `destDir` with strict fail-closed checks:
 * - Rejects multi-disk, encrypted, and unsupported compression methods
 * - Rejects Unix symlinks
 * - Rejects absolute paths, drive letters, null bytes, `..` traversal, and
 *   anything that escapes `destDir` via `confineRealPath`
 * - Enforces entry count and total decompressed byte caps (including zip-bomb
 *   protection via `zlib.inflateRawSync`'s `maxOutputLength`)
 */
export function extractZipSafe(
  zipPath: string,
  destDir: string,
  limits?: { maxEntries?: number; maxTotalBytes?: number }
): void {
  const maxEntries = limits?.maxEntries ?? MAX_INSTALL_FILES
  const maxTotalBytes = limits?.maxTotalBytes ?? MAX_INSTALL_TOTAL_BYTES

  let stat: fs.Stats
  try {
    stat = fs.statSync(zipPath)
  } catch {
    // missing or unreadable archive fails closed
    throw new Error(`Zip archive not found: ${zipPath}`)
  }
  if (!stat.isFile()) {
    throw new Error(`Not a file: ${zipPath}`)
  }
  if (stat.size > MAX_ZIP_FILE_BYTES) {
    throw new Error(
      `Zip archive exceeds maximum size of ${Math.round(MAX_ZIP_FILE_BYTES / 1024 / 1024)} MB`
    )
  }

  const buf = fs.readFileSync(zipPath)
  const eocdOffset = findEocdOffset(buf)
  if (eocdOffset < 0) {
    throw new Error('File is not a valid .zip archive')
  }

  const diskNumber = buf.readUInt16LE(eocdOffset + 4)
  const cdDisk = buf.readUInt16LE(eocdOffset + 6)
  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)

  if (diskNumber !== 0 || cdDisk !== 0) {
    throw new Error('Multi-disk zip archives are not supported')
  }
  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('ZIP64 archives are not supported')
  }
  if (totalEntries > maxEntries) {
    throw new Error(`Zip archive has too many entries (limit: ${maxEntries})`)
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error('Zip archive central directory is truncated or corrupt')
  }

  fs.mkdirSync(destDir, { recursive: true })
  let pos = cdOffset
  let totalBytes = 0

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CD_HEADER_SIG) {
      throw new Error('Zip archive central directory header is corrupt')
    }

    const flags = buf.readUInt16LE(pos + 8)
    const method = buf.readUInt16LE(pos + 10)
    const compressedSize = buf.readUInt32LE(pos + 20)
    const uncompressedSize = buf.readUInt32LE(pos + 24)
    const nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30)
    const commentLen = buf.readUInt16LE(pos + 32)
    const extAttr = buf.readUInt32LE(pos + 38)
    const localHeaderOffset = buf.readUInt32LE(pos + 42)

    if (pos + 46 + nameLen + extraLen + commentLen > buf.length) {
      throw new Error('Zip archive entry metadata is truncated')
    }

    const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8')
    pos += 46 + nameLen + extraLen + commentLen

    if ((flags & 0x01) !== 0) {
      throw new Error('Encrypted zip archives are not supported')
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported zip compression method (${method}) for "${rawName}"`)
    }
    if (((extAttr >>> 16) & UNIX_FILE_TYPE_MASK) === UNIX_SYMLINK_MODE) {
      throw new Error(`Zip archive contains a symlink ("${rawName}"), which is not allowed`)
    }

    const sanitized = sanitizeZipEntryPath(rawName)
    if (isZipMetadataNoise(sanitized.relPath)) continue

    const confined = confineRealPath(destDir, '', sanitized.relPath)
    if (!confined) {
      throw new Error(`Zip entry "${rawName}" escapes the extraction directory`)
    }

    if (sanitized.isDir) {
      fs.mkdirSync(confined, { recursive: true })
      continue
    }

    if (totalBytes + uncompressedSize > maxTotalBytes) {
      throw new Error(
        `Zip archive exceeds maximum extracted size of ${Math.round(maxTotalBytes / 1024 / 1024)} MB`
      )
    }

    if (
      localHeaderOffset + 30 > buf.length ||
      buf.readUInt32LE(localHeaderOffset) !== LOCAL_HEADER_SIG
    ) {
      throw new Error(`Zip local file header is corrupt for "${rawName}"`)
    }
    const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > buf.length) {
      throw new Error(`Zip entry data is truncated for "${rawName}"`)
    }

    const remaining = maxTotalBytes - totalBytes
    const compressed = buf.subarray(dataStart, dataEnd)
    let content: Buffer
    if (method === 0) {
      if (compressed.length > remaining) {
        throw new Error(
          `Zip archive exceeds maximum extracted size of ${Math.round(maxTotalBytes / 1024 / 1024)} MB`
        )
      }
      content = compressed
    } else {
      try {
        content = zlib.inflateRawSync(compressed, { maxOutputLength: remaining })
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) {
          throw new Error(
            `Zip archive exceeds maximum extracted size of ${Math.round(maxTotalBytes / 1024 / 1024)} MB`
          )
        }
        throw new Error(`Failed to decompress zip entry "${rawName}"`)
      }
    }

    totalBytes += content.length
    if (totalBytes > maxTotalBytes) {
      throw new Error(
        `Zip archive exceeds maximum extracted size of ${Math.round(maxTotalBytes / 1024 / 1024)} MB`
      )
    }

    fs.mkdirSync(path.dirname(confined), { recursive: true })
    const rechecked = confineRealPath(destDir, '', sanitized.relPath)
    if (!rechecked) {
      throw new Error(`Zip entry "${rawName}" escapes the extraction directory`)
    }
    fs.writeFileSync(rechecked, content)
  }
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i
  }
  return -1
}

function sanitizeZipEntryPath(rawName: string): { relPath: string; isDir: boolean } {
  if (!rawName || rawName.includes('\0')) {
    throw new Error(`Invalid zip entry path: "${rawName}"`)
  }
  const normalized = rawName.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Zip entry "${rawName}" uses an absolute path, which is not allowed`)
  }
  const isDir = normalized.endsWith('/')
  const stripped = isDir ? normalized.replace(/\/+$/, '') : normalized
  const segments = stripped.split('/').filter((s) => s.length > 0 && s !== '.')
  if (segments.some((s) => s === '..')) {
    throw new Error(`Zip entry "${rawName}" contains path traversal (".."), which is not allowed`)
  }
  if (segments.length === 0) {
    return { relPath: '', isDir: true }
  }
  return { relPath: segments.join('/'), isDir }
}

function isZipMetadataNoise(relPath: string): boolean {
  if (!relPath) return true
  const segments = relPath.split('/')
  if (segments[0] === '__MACOSX') return true
  if (segments[segments.length - 1] === '.DS_Store') return true
  return false
}

/**
 * Stage, validate fail-closed, and install a widget from a local folder, `.zip`
 * archive, or git repository URL into `targetRoot/<id>/`.
 *
 * Never auto-approves permissions; the caller triggers discovery so the newly
 * installed widget appears in pending approval state.
 */
export async function installWidget(
  raw: unknown,
  opts: InstallWidgetOptions = {}
): Promise<WidgetInstallResult> {
  const req = parseInstallRequest(raw)
  if (!req.ok) return { ok: false, error: req.error }

  const targetRoot = opts.targetRoot ?? path.join(os.homedir(), '.kleron', 'widgets')
  const maxFiles = opts.maxFiles ?? MAX_INSTALL_FILES
  const maxTotalBytes = opts.maxTotalBytes ?? MAX_INSTALL_TOTAL_BYTES
  const gitClone = opts.gitClone ?? defaultGitClone

  const tmpStageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-widget-install-'))
  let siblingStageDir: string | null = null

  try {
    let widgetStageDir: string

    if (req.value.source === 'folder') {
      widgetStageDir = path.join(tmpStageRoot, 'widget')
      stageFromFolder(req.value.pathOrUrl, widgetStageDir, { maxFiles, maxTotalBytes })
    } else if (req.value.source === 'zip') {
      const extractDir = path.join(tmpStageRoot, 'extract')
      extractZipSafe(req.value.pathOrUrl, extractDir, { maxEntries: maxFiles, maxTotalBytes })
      widgetStageDir = resolveExtractedWidgetRoot(extractDir)
    } else {
      const checked = validateWidgetGitUrl(req.value.pathOrUrl)
      if (!checked.ok) return { ok: false, error: checked.error }
      const cloneDir = path.join(tmpStageRoot, 'clone')
      await gitClone(checked.url, cloneDir)
      // Strip .git metadata before validation & install.
      fs.rmSync(path.join(cloneDir, '.git'), { recursive: true, force: true })
      verifyNoEscapingSymlinks(cloneDir)
      widgetStageDir = cloneDir
    }

    const validated = validateStagedWidget(widgetStageDir)
    if (!validated.ok) return { ok: false, error: validated.error }

    const { manifest } = validated
    if (!WIDGET_ID_PATTERN.test(manifest.id)) {
      return { ok: false, error: `Invalid widget id "${manifest.id}"` }
    }
    const resolvedRoot = path.resolve(targetRoot)
    const targetDir = path.resolve(resolvedRoot, manifest.id)
    if (path.dirname(targetDir) !== resolvedRoot) {
      return { ok: false, error: `Widget id "${manifest.id}" escapes widgets root` }
    }

    const alreadyExists = fs.existsSync(targetDir)
    if (alreadyExists && !req.value.overwrite) {
      const existingName = readExistingWidgetName(targetDir)
      return {
        ok: false,
        conflict: true,
        id: manifest.id,
        name: manifest.name,
        ...(existingName ? { existingName } : {}),
        error: `Widget "${manifest.id}" is already installed.`
      }
    }

    fs.mkdirSync(resolvedRoot, { recursive: true })
    const token = randomBytes(6).toString('hex')
    siblingStageDir = path.join(resolvedRoot, `.kleron-stage-${manifest.id}-${token}`)
    copyStageToTarget(widgetStageDir, siblingStageDir, {
      maxFiles,
      maxTotalBytes,
      skipDataDir: alreadyExists
    })

    if (alreadyExists) {
      atomicSwapPreservingData(targetDir, siblingStageDir, resolvedRoot, manifest.id, token)
    } else {
      fs.renameSync(siblingStageDir, targetDir)
    }
    siblingStageDir = null

    return {
      ok: true,
      id: manifest.id,
      name: manifest.name,
      manifest,
      overwritten: alreadyExists
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: message }
  } finally {
    fs.rmSync(tmpStageRoot, { recursive: true, force: true })
    if (siblingStageDir && fs.existsSync(siblingStageDir)) {
      fs.rmSync(siblingStageDir, { recursive: true, force: true })
    }
  }
}

function parseInstallRequest(
  raw: unknown
): { ok: true; value: WidgetInstallRequest } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid widget install request' }
  }
  const req = raw as Partial<WidgetInstallRequest>
  const source = req.source as WidgetInstallSource | undefined
  if (source !== 'folder' && source !== 'zip' && source !== 'git') {
    return { ok: false, error: 'Install source must be "folder", "zip", or "git"' }
  }
  if (typeof req.pathOrUrl !== 'string' || !req.pathOrUrl.trim()) {
    return { ok: false, error: 'Source path or URL is required' }
  }
  return {
    ok: true,
    value: {
      source,
      pathOrUrl: req.pathOrUrl.trim(),
      overwrite: req.overwrite === true
    }
  }
}

function defaultGitClone(url: string, destDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['clone', '--depth', '1', '--single-branch', '--', url, destDir],
      {
        timeout: GIT_CLONE_TIMEOUT_MS,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
      },
      (err, _stdout, stderr) => {
        if (!err) {
          resolve()
          return
        }
        const detail = stderr?.trim()
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          reject(new Error('git is not installed or not available on PATH'))
          return
        }
        if ((err as { killed?: boolean }).killed) {
          reject(new Error('git clone timed out'))
          return
        }
        reject(
          new Error(detail ? `git clone failed: ${detail}` : `git clone failed: ${err.message}`)
        )
      }
    )
  })
}

function stageFromFolder(
  srcPath: string,
  destDir: string,
  limits: { maxFiles: number; maxTotalBytes: number }
): void {
  let realSrc: string
  try {
    realSrc = fs.realpathSync(srcPath)
  } catch {
    // missing or inaccessible folder fails closed
    throw new Error(`Folder not found: ${srcPath}`)
  }
  if (!fs.statSync(realSrc).isDirectory()) {
    throw new Error(`Not a directory: ${srcPath}`)
  }

  const manifestPath = path.join(realSrc, 'manifest.json')
  if (!fs.existsSync(manifestPath) || !fs.statSync(manifestPath).isFile()) {
    throw new Error(`manifest.json not found in ${srcPath}`)
  }

  let hasBackend = false
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as { backend?: unknown }
    hasBackend = !!parsed && typeof parsed === 'object' && !!parsed.backend
  } catch {
    // invalid JSON will be reported cleanly by validateStagedWidget after copy
  }

  fs.mkdirSync(destDir, { recursive: true })
  const state = { files: 0, bytes: 0 }
  copyTreeConfined(realSrc, realSrc, destDir, state, {
    ...limits,
    skipNodeModules: !hasBackend,
    skipDataDir: false
  })
}

function copyStageToTarget(
  srcDir: string,
  destDir: string,
  opts: { maxFiles: number; maxTotalBytes: number; skipDataDir: boolean }
): void {
  const realSrc = fs.realpathSync(srcDir)
  fs.mkdirSync(destDir, { recursive: true })
  const state = { files: 0, bytes: 0 }
  copyTreeConfined(realSrc, realSrc, destDir, state, {
    maxFiles: opts.maxFiles,
    maxTotalBytes: opts.maxTotalBytes,
    skipNodeModules: false,
    skipDataDir: opts.skipDataDir
  })
}

function copyTreeConfined(
  rootSrc: string,
  currentSrc: string,
  currentDest: string,
  state: { files: number; bytes: number },
  opts: {
    maxFiles: number
    maxTotalBytes: number
    skipNodeModules: boolean
    skipDataDir: boolean
  }
): void {
  const isRoot = currentSrc === rootSrc
  for (const entry of fs.readdirSync(currentSrc, { withFileTypes: true })) {
    const name = entry.name
    if (name === '.git' || name === '.DS_Store' || name === '__MACOSX') continue
    if (opts.skipNodeModules && name === 'node_modules') continue
    if (isRoot && opts.skipDataDir && name === 'data') continue

    const srcEntry = path.join(currentSrc, name)
    const destEntry = path.join(currentDest, name)
    const lstat = fs.lstatSync(srcEntry)

    if (lstat.isSymbolicLink()) {
      let realTarget: string
      try {
        realTarget = fs.realpathSync(srcEntry)
      } catch {
        // dangling symlink fails closed
        throw new Error(
          `Widget contains a dangling symlink ("${path.relative(rootSrc, srcEntry)}")`
        )
      }
      if (realTarget !== rootSrc && !realTarget.startsWith(rootSrc + path.sep)) {
        throw new Error(
          `Widget contains a symlink ("${path.relative(rootSrc, srcEntry)}") that escapes the widget folder`
        )
      }
      const targetStat = fs.statSync(realTarget)
      if (targetStat.isDirectory()) {
        fs.mkdirSync(destEntry, { recursive: true })
        copyTreeConfined(rootSrc, realTarget, destEntry, state, opts)
      } else if (targetStat.isFile()) {
        copyOneFile(realTarget, destEntry, targetStat.size, state, opts)
      }
      continue
    }

    if (lstat.isDirectory()) {
      fs.mkdirSync(destEntry, { recursive: true })
      copyTreeConfined(rootSrc, srcEntry, destEntry, state, opts)
    } else if (lstat.isFile()) {
      copyOneFile(srcEntry, destEntry, lstat.size, state, opts)
    }
  }
}

function copyOneFile(
  srcFile: string,
  destFile: string,
  size: number,
  state: { files: number; bytes: number },
  opts: { maxFiles: number; maxTotalBytes: number }
): void {
  state.files += 1
  if (state.files > opts.maxFiles) {
    throw new Error(`Widget has too many files (limit: ${opts.maxFiles})`)
  }
  state.bytes += size
  if (state.bytes > opts.maxTotalBytes) {
    throw new Error(
      `Widget exceeds maximum size of ${Math.round(opts.maxTotalBytes / 1024 / 1024)} MB`
    )
  }
  fs.copyFileSync(srcFile, destFile)
}

function resolveExtractedWidgetRoot(extractDir: string): string {
  const rootManifest = path.join(extractDir, 'manifest.json')
  if (fs.existsSync(rootManifest) && fs.statSync(rootManifest).isFile()) {
    return extractDir
  }
  const topEntries = fs
    .readdirSync(extractDir, { withFileTypes: true })
    .filter((e) => e.name !== '__MACOSX' && e.name !== '.DS_Store')

  if (topEntries.length === 1 && topEntries[0].isDirectory()) {
    const nested = path.join(extractDir, topEntries[0].name)
    const nestedManifest = path.join(nested, 'manifest.json')
    if (fs.existsSync(nestedManifest) && fs.statSync(nestedManifest).isFile()) {
      return nested
    }
  }
  throw new Error('manifest.json not found at archive root (or inside a single top-level folder)')
}

function verifyNoEscapingSymlinks(rootDir: string): void {
  const realRoot = fs.realpathSync(rootDir)
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const lstat = fs.lstatSync(full)
      if (lstat.isSymbolicLink()) {
        let target: string
        try {
          target = fs.realpathSync(full)
        } catch {
          // dangling symlink fails closed
          throw new Error(`Widget contains a dangling symlink ("${path.relative(realRoot, full)}")`)
        }
        if (target !== realRoot && !target.startsWith(realRoot + path.sep)) {
          throw new Error(
            `Widget contains a symlink ("${path.relative(realRoot, full)}") that escapes the widget folder`
          )
        }
      } else if (lstat.isDirectory()) {
        walk(full)
      }
    }
  }
  walk(realRoot)
}

function validateStagedWidget(
  widgetDir: string
): { ok: true; manifest: WidgetManifest } | { ok: false; error: string } {
  const manifestPath = path.join(widgetDir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) {
    return { ok: false, error: 'manifest.json not found' }
  }

  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
  } catch {
    // malformed JSON fails closed
    return { ok: false, error: 'manifest.json is not valid JSON' }
  }

  const validation = validateWidgetManifest(raw)
  if (!validation.ok) {
    return { ok: false, error: validation.error }
  }
  const { manifest } = validation

  if (isProjectWidgetId(manifest.id)) {
    return {
      ok: false,
      error: 'ids ending in "--" and 8 hex digits are reserved for project widgets'
    }
  }

  const entryFile =
    validation.entry ?? (confinedFileExists(widgetDir, 'index.html') ? 'index.html' : 'index.js')
  const entryErr = verifyConfinedFile(widgetDir, entryFile, 'entry')
  if (entryErr) return { ok: false, error: entryErr }

  if (manifest.backend) {
    const backendErr = verifyConfinedFile(widgetDir, manifest.backend.entry, 'backend.entry')
    if (backendErr) return { ok: false, error: backendErr }
    if (typeof manifest.backend.mcp === 'object' && manifest.backend.mcp.entry) {
      const mcpErr = verifyConfinedFile(widgetDir, manifest.backend.mcp.entry, 'backend.mcp.entry')
      if (mcpErr) return { ok: false, error: mcpErr }
    }
  }

  return { ok: true, manifest }
}

function confinedFileExists(rootDir: string, rel: string): boolean {
  const resolved = confineRealPath(rootDir, '', rel)
  if (!resolved) return false
  try {
    return fs.statSync(resolved).isFile()
  } catch {
    // missing file: caller falls back to index.js
    return false
  }
}

function verifyConfinedFile(widgetDir: string, rel: string, field: string): string | null {
  const resolved = confineRealPath(widgetDir, '', rel)
  if (!resolved) return `${field} "${rel}" escapes the widget folder`
  try {
    if (!fs.statSync(resolved).isFile()) return `${field} "${rel}" is not a file`
  } catch {
    // missing file fails closed
    return `${field} "${rel}" not found`
  }
  return null
}

function readExistingWidgetName(targetDir: string): string | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(targetDir, 'manifest.json'), 'utf-8')) as {
      name?: unknown
    }
    return typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : undefined
  } catch {
    // existing folder may not have a readable manifest; omit name
    return undefined
  }
}

function atomicSwapPreservingData(
  targetDir: string,
  nextDir: string,
  targetRoot: string,
  id: string,
  token: string
): void {
  const backupDir = path.join(targetRoot, `.kleron-backup-${id}-${token}`)
  fs.renameSync(targetDir, backupDir)
  try {
    fs.renameSync(nextDir, targetDir)
    const oldData = path.join(backupDir, 'data')
    if (fs.existsSync(oldData) && !fs.lstatSync(oldData).isSymbolicLink()) {
      const newData = path.join(targetDir, 'data')
      if (fs.existsSync(newData)) {
        fs.rmSync(newData, { recursive: true, force: true })
      }
      fs.renameSync(oldData, newData)
    }
    fs.rmSync(backupDir, { recursive: true, force: true })
  } catch (err) {
    // Roll back to the backup so an existing widget is never lost.
    try {
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true })
      }
      if (fs.existsSync(backupDir)) {
        fs.renameSync(backupDir, targetDir)
      }
    } catch {
      // best-effort rollback; original error still propagates
    }
    throw err
  }
}
