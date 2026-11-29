// =============================================================================
// Filesystem IPC — fs:* handlers (directory listing, read/write, create,
// rename, duplicate, reveal, move/copy/staged delete, watch teardown) plus
// screenshot:saveTempFile.
// =============================================================================
// Extracted from src/main/index.ts. Project-root containment goes through
// checkWithinWorkspace (`gate`), which throws readable errors; the handlers that
// intentionally bypass it (fs:readDirectory, fs:listAllFiles) still do.
// =============================================================================

import { ipcMain, shell } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { checkWithinWorkspace } from '../services/projectState'
import type { FileWatcherService } from '../services/FileWatcherService'
import {
  describeFsError,
  EXPLORER,
  freeSiblingName,
  type FileOpsService
} from '../services/fileOps'
import type { FileTransferOptions, FsExistsResult } from '../../shared/fileOps'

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
function readable<T>(abs: string, run: () => T): T {
  try {
    return run()
  } catch (err) {
    throw describeFsError(err, ...where(abs))
  }
}

/**
 * Read a gated file, or null when it is missing: the one way the read handlers
 * report a missing file. Every other failure (a folder, no permission, outside
 * the workspace) throws a readable error.
 */
function readOrNull<T>(filePath: string, read: (abs: string) => T): T | null {
  const resolved = gate(filePath, 'open')
  try {
    return read(resolved)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw describeFsError(err, ...where(resolved))
  }
}

/**
 * Every file in `rootDir` the user would consider part of the project, as paths
 * relative to it. Deliberately outside the workspace gate — the file explorer
 * and command palette both browse checkouts the app has not opened as a project.
 */
async function listProjectFiles(rootDir: string): Promise<string[]> {
  // Prefer git ls-files — it respects .gitignore automatically
  try {
    const { execFile } = await import('child_process')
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

export function registerFilesystemHandlers(
  fileWatcherService: FileWatcherService,
  fileOps: FileOpsService
): void {
  ipcMain.handle('fs:readDirectory', async (_event, dirPath: string) => {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
    return entries
      .map((e) => ({
        name: e.name,
        path: path.join(dirPath, e.name),
        type: (e.isDirectory() ? 'directory' : 'file') as 'directory' | 'file',
        ext: e.isFile() ? path.extname(e.name).slice(1) || undefined : undefined,
        children: undefined
      }))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
        return a.name.localeCompare(b.name)
      })
  })

  ipcMain.handle('fs:listAllFiles', async (_e, rootDir: string) => listProjectFiles(rootDir))

  // Recently-modified project files (WS15 — editor empty state). Same listing as
  // fs:listAllFiles, stat'd and ordered newest-first. The cap is generous
  // because the caller filters by its own notion of an openable file before it
  // slices; returning only a handful here would let a run of images or docs
  // starve the list.
  ipcMain.handle('fs:recentFiles', async (_e, rootDir: string, limit?: number) => {
    const files = await listProjectFiles(rootDir)
    const stamped: { path: string; modified: number }[] = []

    // Sequential rather than a Promise.all over the whole repo — a large
    // checkout is tens of thousands of paths, and flooding the thread pool
    // stalls every other fs IPC behind it.
    for (const rel of files) {
      try {
        const stat = await fs.promises.stat(path.join(rootDir, rel))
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

  ipcMain.handle('fs:readFile', (_event, filePath: string) =>
    readOrNull(filePath, (abs) => fs.readFileSync(abs, 'utf-8'))
  )

  // Binary read for media (images/audio/video) — returns the raw bytes as a
  // Buffer (delivered to the renderer as a Uint8Array). The Media panel uses
  // this to build an in-memory blob URL; the utf-8 fs:readFile corrupts binary.
  ipcMain.handle('fs:readFileBytes', (_event, filePath: string) =>
    readOrNull(filePath, (abs) => fs.readFileSync(abs))
  )

  ipcMain.handle('fs:writeFile', (_event, filePath: string, content: string) => {
    const resolved = gate(filePath, 'save')
    readable(resolved, () => {
      fs.mkdirSync(path.dirname(resolved), { recursive: true })
      fs.writeFileSync(resolved, content, 'utf-8')
    })
  })

  ipcMain.handle('screenshot:saveTempFile', (_event, dataUri: string) => {
    const match = dataUri.match(/^data:image\/(\w+);base64,(.+)$/)
    if (!match) throw new Error('Invalid data URI')
    const ext = match[1]
    const buffer = Buffer.from(match[2], 'base64')
    const dir = path.join(os.tmpdir(), 'kleron-screenshots')
    fs.mkdirSync(dir, { recursive: true })
    const filePath = path.join(dir, `${crypto.randomUUID()}.${ext}`)
    fs.writeFileSync(filePath, buffer)
    return filePath
  })

  // Write a pasted/dragged image blob (base64 data URI) to an EPHEMERAL temp
  // file. Persistence now rides on the chat message itself (base64 message part
  // in chat.db, see WS10-3), so this file only exists to feed the temp-file
  // delivery path — the agent Reads it when the active model can't take inline
  // image blocks. tmpdir (like screenshots) avoids unbounded orphan buildup in
  // userData. Returns the absolute path.
  ipcMain.handle('attachments:writeImage', (_event, dataUri: string) => {
    const match = dataUri.match(/^data:(image\/[\w.+-]+);base64,(.+)$/)
    if (!match) throw new Error('Invalid image data URI')
    const ext = match[1].split('/')[1]?.split('+')[0] || 'png'
    const buffer = Buffer.from(match[2], 'base64')
    const dir = path.join(os.tmpdir(), 'kleron-attachments')
    fs.mkdirSync(dir, { recursive: true })
    const filePath = path.join(dir, `${crypto.randomUUID()}.${ext}`)
    fs.writeFileSync(filePath, buffer)
    return filePath
  })

  ipcMain.handle('fs:ensureDir', (_event, dirPath: string) => {
    const resolved = gate(dirPath, 'create')
    readable(resolved, () => fs.mkdirSync(resolved, { recursive: true }))
  })

  // Answers instead of throwing (WS26-4): a path outside every root is
  // `exists: false` with a reason, so the renderer can tell it from a missing file.
  ipcMain.handle('fs:exists', (_event, filePath: string): FsExistsResult => {
    const check = checkWithinWorkspace(filePath)
    if (!check.ok) return { exists: false, reason: check.reason }
    return { exists: fs.existsSync(check.resolved) }
  })

  ipcMain.handle(
    'fs:createFile',
    (_event, { dirPath, name }: { dirPath: string; name: string }) => {
      const resolved = gate(path.join(dirPath, name), 'create')
      readable(resolved, () => {
        fs.mkdirSync(path.dirname(resolved), { recursive: true })
        fs.writeFileSync(resolved, '', 'utf-8')
      })
      return resolved
    }
  )

  ipcMain.handle('fs:createDir', (_event, { dirPath, name }: { dirPath: string; name: string }) => {
    const resolved = gate(path.join(dirPath, name), 'create')
    readable(resolved, () => fs.mkdirSync(resolved, { recursive: true }))
    return resolved
  })

  ipcMain.handle(
    'fs:rename',
    (_event, { oldPath, newPath }: { oldPath: string; newPath: string }) => {
      const resolvedOld = gate(oldPath, 'rename')
      const resolvedNew = gate(newPath, 'rename')
      try {
        fs.renameSync(resolvedOld, resolvedNew)
      } catch (err) {
        // A missing entry is the source; a clash or permission error is the target's.
        const named = (err as NodeJS.ErrnoException).code === 'ENOENT' ? resolvedOld : resolvedNew
        throw describeFsError(err, ...where(named))
      }
    }
  )

  // Reveal in the OS file manager (WS29-10).
  ipcMain.handle('fs:reveal', (_event, filepath: string) => {
    const resolved = gate(filepath, 'reveal')
    if (!fs.existsSync(resolved)) throw describeFsError({ code: 'ENOENT' }, ...where(resolved))
    shell.showItemInFolder(resolved)
  })

  ipcMain.handle('fs:duplicate', (_event, { filepath }: { filepath: string }) => {
    const resolved = gate(filepath, 'duplicate')
    const dir = path.dirname(resolved)
    const newPath = path.join(dir, freeSiblingName(dir, path.basename(resolved)))
    readable(resolved, () => fs.copyFileSync(resolved, newPath))
    return newPath
  })

  // -----------------------------------------------------------------------
  // Move, copy and staged delete (WS29-2) — confinement lives in FileOpsService
  // -----------------------------------------------------------------------

  ipcMain.handle(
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

  ipcMain.handle(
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

  ipcMain.handle('fs:stageDelete', (_event, paths: string[]) => fileOps.stageDelete(paths))
  ipcMain.handle('fs:restoreStaged', (_event, stageId: string) => fileOps.restoreStaged(stageId))
  ipcMain.handle('fs:flushStaged', (_event, stageId: string) => fileOps.flushStaged(stageId))

  // -----------------------------------------------------------------------
  // File watcher IPC (fs:watch / fs:changed)
  // -----------------------------------------------------------------------

  ipcMain.handle('fs:unwatch', () => {
    fileWatcherService.stop()
  })
}
