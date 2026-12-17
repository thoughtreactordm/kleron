// =============================================================================
// Filesystem IPC — fs:* handlers (directory listing, read/write, create,
// rename, duplicate, reveal, move/copy/staged delete, watch teardown) plus
// screenshot:saveTempFile.
// =============================================================================
// Extracted from src/main/index.ts. Project-root containment goes through
// checkWithinWorkspace (`gate`), which resolves symlinks and throws readable errors.
// =============================================================================

import { shell } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { checkWithinWorkspace } from '../services/projectState'
import {
  describeFsError,
  EXPLORER,
  freeSiblingName,
  statOrNull,
  type FileOpsService
} from '../services/fileOps'
import {
  BINARY_SNIFF_BYTES,
  MAX_REVIEW_FILE_BYTES,
  type CappedRead,
  type FileTransferOptions,
  type FsExistsResult
} from '../../shared/fileOps'
import { hasAsarSegment } from '../util/projectIgnore'
import { handleIpc } from './typedIpc'

// ── Readable errors (WS26-4) ────────────────────────────────────────────────
// Same wording as FileOpsService, so every fs:* handler reads alike in a toast.

/** The name and folder `describeFsError` words a failure with. */
function where(abs: string): [string, string, string] {
  return [path.basename(abs) || abs, path.dirname(abs), EXPLORER]
}

/**
 * `filePath` resolved, or a readable error when it is outside every live space
 * root and app root. `verb` is what the handler would have done to it.
 */
function gate(filePath: string, verb: string): string {
  const check = checkWithinWorkspace(filePath)
  if (check.ok) return check.resolved
  if (check.reason === 'no-workspace') {
    throw new Error(
      `No workspace is open, so Kleron can't ${verb} files. Open a project and retry.`
    )
  }
  const name = path.basename(filePath) || filePath
  throw new Error(`"${name}" is outside the workspace, so Kleron won't ${verb} it.`)
}

/** Run an fs call on `abs`, rethrowing its failure as a readable sentence. */
async function readable<T>(abs: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    throw describeFsError(err, ...where(abs))
  }
}

/**
 * Read a gated file, or null when it is missing: the one way the read handlers
 * report a missing file. Every other failure (a folder, no permission, outside
 * the workspace) throws a readable error.
 */
async function readOrNull<T>(
  filePath: string,
  read: (abs: string) => Promise<T>
): Promise<T | null> {
  const resolved = gate(filePath, 'open')
  try {
    return await read(resolved)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw describeFsError(err, ...where(resolved))
  }
}

/**
 * Read `abs` as utf-8 unless it is binary (a NUL in its first
 * {@link BINARY_SNIFF_BYTES}, found before reading further) or over
 * {@link MAX_REVIEW_FILE_BYTES}. The size is checked on the open handle and the read itself stops one byte past the
 * limit, so a file that grows after the check cannot be read whole.
 */
async function readCapped(abs: string): Promise<CappedRead> {
  const handle = await fs.promises.open(abs, 'r')
  try {
    if ((await handle.stat()).size > MAX_REVIEW_FILE_BYTES) return { status: 'too-large' }
    const chunks: Buffer[] = []
    let total = 0
    for (;;) {
      const buf = Buffer.allocUnsafe(Math.min(1024 * 1024, MAX_REVIEW_FILE_BYTES + 1 - total))
      const { bytesRead } = await handle.read(buf, 0, buf.length, null)
      if (bytesRead === 0) break
      // Binary is judged on the file's first bytes, before reading any more.
      if (
        total < BINARY_SNIFF_BYTES &&
        buf.subarray(0, Math.min(bytesRead, BINARY_SNIFF_BYTES - total)).includes(0)
      ) {
        return { status: 'binary' }
      }
      total += bytesRead
      if (total > MAX_REVIEW_FILE_BYTES) return { status: 'too-large' }
      chunks.push(buf.subarray(0, bytesRead))
    }
    return { status: 'ok', content: Buffer.concat(chunks).toString('utf-8') }
  } finally {
    await handle.close()
  }
}

/** Write base64 `data` to a fresh `<uuid>.<ext>` under `os.tmpdir()/<folder>`; its path. */
async function writeTempFile(folder: string, ext: string, data: string): Promise<string> {
  const dir = path.join(os.tmpdir(), folder)
  await fs.promises.mkdir(dir, { recursive: true })
  const filePath = path.join(dir, `${crypto.randomUUID()}.${ext}`)
  await fs.promises.writeFile(filePath, Buffer.from(data, 'base64'))
  return filePath
}

async function listProjectFiles(rootDir: string): Promise<string[]> {
  // Prefer git ls-files — it respects .gitignore automatically
  try {
    const { execFile } = await import('../platform/process')
    const { promisify } = await import('util')
    const execFileAsync = promisify(execFile)
    const { stdout } = await execFileAsync(
      'git',
      ['ls-files', '--cached', '--others', '--exclude-standard'],
      { cwd: rootDir, maxBuffer: 10 * 1024 * 1024 }
    )
    const files = stdout.split('\n').filter(Boolean)
    if (files.length > 0) return files
  } catch {
    // Not a git repo or git not available — fall through to manual walk
  }

  // Fallback: manual walk with common build/tool dirs excluded
  const IGNORE_DIRS = new Set([
    'node_modules',
    'dist',
    'out',
    'build',
    '.cache',
    '.turbo',
    '__pycache__',
    '.venv',
    'venv',
    'target',
    '.gradle',
    'vendor',
    'coverage',
    '.nyc_output',
    '.parcel-cache',
    '.next',
    '.nuxt',
    '.svelte-kit',
    'storybook-static',
    '.expo',
    '.angular'
  ])
  const results: string[] = []
  async function walk(dir: string): Promise<void> {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      // unreadable or vanished directory: skip it (per-directory in a walk, so no log)
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || IGNORE_DIRS.has(entry.name)) continue
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(fullPath)
      } else if (entry.isFile()) {
        results.push(path.relative(rootDir, fullPath).replace(/\\/g, '/'))
      }
    }
  }
  await walk(rootDir)
  return results
}

export function registerFilesystemHandlers(fileOps: FileOpsService): void {
  handleIpc('fs:readDirectory', async (_event, dirPath: string) => {
    const resolved = gate(dirPath, 'read')
    const entries = await fs.promises.readdir(resolved, { withFileTypes: true })
    return entries
      .map((e) => ({
        name: e.name,
        path: path.join(resolved, e.name),
        type: (e.isDirectory() ? 'directory' : 'file') as 'directory' | 'file',
        ext: e.isFile() ? path.extname(e.name).slice(1) || undefined : undefined,
        children: undefined
      }))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
        return a.name.localeCompare(b.name)
      })
  })

  handleIpc('fs:listAllFiles', async (_e, rootDir: string) => {
    const resolved = gate(rootDir, 'list')
    return listProjectFiles(resolved)
  })

  // Recently-modified project files (WS15 — editor empty state). Same listing as
  // fs:listAllFiles, stat'd and ordered newest-first. The cap is generous
  // because the caller filters by its own notion of an openable file before it
  // slices; returning only a handful here would let a run of images or docs
  // starve the list.
  handleIpc('fs:recentFiles', async (_e, rootDir: string, limit?: number) => {
    const resolved = gate(rootDir, 'list')
    const files = await listProjectFiles(resolved)
    const stamped: { path: string; modified: number }[] = []

    // Sequential rather than a Promise.all over the whole repo — a large
    // checkout is tens of thousands of paths, and flooding the thread pool
    // stalls every other fs IPC behind it.
    for (const rel of files) {
      // Never stat an asar archive: a stat under Electron's asar shim opens
      // the archive and pins it for the process lifetime (see projectIgnore).
      if (hasAsarSegment(rel)) continue
      try {
        const stat = await fs.promises.stat(path.join(resolved, rel))
        stamped.push({ path: rel, modified: stat.mtimeMs })
      } catch {
        // Listed but unreadable — a stale index entry or a broken symlink.
      }
    }

    stamped.sort((a, b) => b.modified - a.modified)
    return stamped.slice(0, limit ?? 200)
  })

  // -----------------------------------------------------------------------
  // File IPC handlers (WS-2)
  // -----------------------------------------------------------------------

  handleIpc('fs:readFile', (_event, filePath: string) =>
    readOrNull(filePath, (abs) => fs.promises.readFile(abs, 'utf-8'))
  )

  // fs:readFile for reads nobody asked for (review loads): a file over
  // MAX_REVIEW_FILE_BYTES comes back as `too-large`, and a binary one as `binary`, without content.
  handleIpc('fs:readFileCapped', async (_event, filePath: string): Promise<CappedRead> => {
    return (
      (await readOrNull(filePath, (abs) =>
        hasAsarSegment(abs) ? Promise.resolve({ status: 'binary' }) : readCapped(abs)
      )) ?? { status: 'missing' }
    )
  })

  // Binary read for media (images/audio/video) — returns the raw bytes as a
  // Buffer (delivered to the renderer as a Uint8Array). The Media panel uses
  // this to build an in-memory blob URL; the utf-8 fs:readFile corrupts binary.
  handleIpc('fs:readFileBytes', (_event, filePath: string) =>
    readOrNull(filePath, (abs) => fs.promises.readFile(abs))
  )

  handleIpc('fs:writeFile', async (_event, filePath: string, content: string) => {
    const resolved = gate(filePath, 'save')
    await readable(resolved, async () => {
      await fs.promises.mkdir(path.dirname(resolved), { recursive: true })
      await fs.promises.writeFile(resolved, content, 'utf-8')
    })
  })

  handleIpc('screenshot:saveTempFile', async (_event, dataUri: string) => {
    const match = dataUri.match(/^data:image\/(\w+);base64,(.+)$/)
    if (!match) throw new Error('Invalid data URI')
    return writeTempFile('kleron-screenshots', match[1], match[2])
  })

  // Write a pasted/dragged image blob (base64 data URI) to an EPHEMERAL temp
  // file. Persistence now rides on the chat message itself (base64 message part
  // in chat.db, see WS10-3), so this file only exists to feed the temp-file
  // delivery path — the agent Reads it when the active model can't take inline
  // image blocks. tmpdir (like screenshots) avoids unbounded orphan buildup in
  // userData. Returns the absolute path.
  handleIpc('attachments:writeImage', async (_event, dataUri: string) => {
    const match = dataUri.match(/^data:(image\/[\w.+-]+);base64,(.+)$/)
    if (!match) throw new Error('Invalid image data URI')
    const ext = match[1].split('/')[1]?.split('+')[0] || 'png'
    return writeTempFile('kleron-attachments', ext, match[2])
  })

  handleIpc('fs:ensureDir', async (_event, dirPath: string) => {
    const resolved = gate(dirPath, 'create')
    await readable(resolved, () => fs.promises.mkdir(resolved, { recursive: true }))
  })

  // Answers instead of throwing (WS26-4): a path outside every root is
  // `exists: false` with a reason, so the renderer can tell it from a missing file.
  handleIpc('fs:exists', async (_event, filePath: string): Promise<FsExistsResult> => {
    const check = checkWithinWorkspace(filePath)
    if (!check.ok) return { exists: false, reason: check.reason }
    return { exists: !!(await statOrNull(check.resolved)) }
  })

  handleIpc(
    'fs:createFile',
    async (_event, { dirPath, name }: { dirPath: string; name: string }) => {
      const resolved = gate(path.join(dirPath, name), 'create')
      await readable(resolved, async () => {
        await fs.promises.mkdir(path.dirname(resolved), { recursive: true })
        await fs.promises.writeFile(resolved, '', 'utf-8')
      })
      return resolved
    }
  )

  handleIpc(
    'fs:createDir',
    async (_event, { dirPath, name }: { dirPath: string; name: string }) => {
      const resolved = gate(path.join(dirPath, name), 'create')
      await readable(resolved, () => fs.promises.mkdir(resolved, { recursive: true }))
      return resolved
    }
  )

  handleIpc(
    'fs:rename',
    async (_event, { oldPath, newPath }: { oldPath: string; newPath: string }) => {
      const resolvedOld = gate(oldPath, 'rename')
      const resolvedNew = gate(newPath, 'rename')
      try {
        await fs.promises.rename(resolvedOld, resolvedNew)
      } catch (err) {
        // A missing entry is the source; a clash or permission error is the target's.
        const named = (err as NodeJS.ErrnoException).code === 'ENOENT' ? resolvedOld : resolvedNew
        throw describeFsError(err, ...where(named))
      }
    }
  )

  // Reveal in the OS file manager (WS29-10).
  handleIpc('fs:reveal', async (_event, filepath: string) => {
    const resolved = gate(filepath, 'reveal')
    if (!(await statOrNull(resolved))) throw describeFsError({ code: 'ENOENT' }, ...where(resolved))
    shell.showItemInFolder(resolved)
  })

  handleIpc('fs:duplicate', async (_event, { filepath }: { filepath: string }) => {
    const resolved = gate(filepath, 'duplicate')
    const dir = path.dirname(resolved)
    const newPath = path.join(dir, await freeSiblingName(dir, path.basename(resolved)))
    await readable(resolved, () => fs.promises.copyFile(resolved, newPath))
    return newPath
  })

  // -----------------------------------------------------------------------
  // Move, copy and staged delete (WS29-2) — confinement lives in FileOpsService
  // -----------------------------------------------------------------------

  handleIpc(
    'fs:move',
    (
      _event,
      {
        sources,
        targetDir,
        options
      }: { sources: string[]; targetDir: string; options?: FileTransferOptions }
    ) => fileOps.move(sources, targetDir, options)
  )

  handleIpc(
    'fs:copy',
    (
      _event,
      {
        sources,
        targetDir,
        options
      }: { sources: string[]; targetDir: string; options?: FileTransferOptions }
    ) => fileOps.copy(sources, targetDir, options)
  )

  handleIpc('fs:stageDelete', (_event, paths: string[]) => fileOps.stageDelete(paths))
  handleIpc('fs:restoreStaged', (_event, stageId: string) => fileOps.restoreStaged(stageId))
  handleIpc('fs:flushStaged', (_event, stageId: string) => fileOps.flushStaged(stageId))
}
