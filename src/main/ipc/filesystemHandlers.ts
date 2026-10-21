// =============================================================================
// Filesystem IPC — fs:* handlers (directory listing, read/write, create,
// rename, duplicate, delete, move/copy/staged delete, watch teardown) plus
// screenshot:saveTempFile.
// =============================================================================
// Extracted verbatim from src/main/index.ts. Project-root containment via
// assertWithinWorkspace is preserved; the handlers that intentionally bypass it
// (fs:readDirectory, fs:listAllFiles) still do. Channel strings and argument
// shapes are unchanged.
// =============================================================================

import { ipcMain } from 'electron'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { assertWithinWorkspace } from '../services/projectState'
import type { FileWatcherService } from '../services/FileWatcherService'
import { freeSiblingName, type FileOpsService } from '../services/fileOps'
import type { FileTransferOptions } from '../../shared/fileOps'

/**
 * Every file in `rootDir` the user would consider part of the project, as paths
 * relative to it. Deliberately outside `assertWithinWorkspace` — the file explorer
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

  ipcMain.handle('fs:readFile', (_event, filePath: string) => {
    const resolved = assertWithinWorkspace(filePath)
    if (!fs.existsSync(resolved)) return null
    return fs.readFileSync(resolved, 'utf-8')
  })

  // Binary read for media (images/audio/video) — returns the raw bytes as a
  // Buffer (delivered to the renderer as a Uint8Array). The Media panel uses
  // this to build an in-memory blob URL; the utf-8 fs:readFile corrupts binary.
  ipcMain.handle('fs:readFileBytes', (_event, filePath: string) => {
    const resolved = assertWithinWorkspace(filePath)
    if (!fs.existsSync(resolved)) return null
    return fs.readFileSync(resolved)
  })

  ipcMain.handle('fs:writeFile', (_event, filePath: string, content: string) => {
    const resolved = assertWithinWorkspace(filePath)
    fs.mkdirSync(path.dirname(resolved), { recursive: true })
    fs.writeFileSync(resolved, content, 'utf-8')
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
    const resolved = assertWithinWorkspace(dirPath)
    fs.mkdirSync(resolved, { recursive: true })
  })

  ipcMain.handle('fs:exists', (_event, filePath: string) => {
    const resolved = assertWithinWorkspace(filePath)
    return fs.existsSync(resolved)
  })

  ipcMain.handle('fs:deleteFile', (_event, filePath: string) => {
    const resolved = assertWithinWorkspace(filePath)
    fs.rmSync(resolved, { recursive: false })
  })

  ipcMain.handle('fs:deleteDir', (_event, dirPath: string) => {
    const resolved = assertWithinWorkspace(dirPath)
    fs.rmSync(resolved, { recursive: true })
  })

  ipcMain.handle(
    'fs:createFile',
    (_event, { dirPath, name }: { dirPath: string; name: string }) => {
      const resolved = assertWithinWorkspace(path.join(dirPath, name))
      fs.mkdirSync(path.dirname(resolved), { recursive: true })
      fs.writeFileSync(resolved, '', 'utf-8')
      return resolved
    }
  )

  ipcMain.handle('fs:createDir', (_event, { dirPath, name }: { dirPath: string; name: string }) => {
    const resolved = assertWithinWorkspace(path.join(dirPath, name))
    fs.mkdirSync(resolved, { recursive: true })
    return resolved
  })

  ipcMain.handle(
    'fs:rename',
    (_event, { oldPath, newPath }: { oldPath: string; newPath: string }) => {
      const resolvedOld = assertWithinWorkspace(oldPath)
      const resolvedNew = assertWithinWorkspace(newPath)
      fs.renameSync(resolvedOld, resolvedNew)
    }
  )

  ipcMain.handle('fs:duplicate', (_event, { filepath }: { filepath: string }) => {
    const resolved = assertWithinWorkspace(filepath)
    const dir = path.dirname(resolved)
    const newPath = path.join(dir, freeSiblingName(dir, path.basename(resolved)))
    fs.copyFileSync(resolved, newPath)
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
