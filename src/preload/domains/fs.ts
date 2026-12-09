import { invokeIpc, invokeFs, onIpc } from '../ipc'
import type { FileTransferOptions } from '@shared/fileOps'
import type { SearchDoneEvent, SearchResultsEvent, SearchStartOptions } from '@shared/search'
import type { SpaceTag } from '@shared/spaces'

export const fsApi = {
  readDirectory: (dirPath: string) => invokeIpc('fs:readDirectory', dirPath),

  // File IPC (WS-2)
  fsReadFile: (filePath: string) =>
    invokeFs('fs:readFile', filePath).then((v) => {
      if (v === null) throw new Error(`File not found: ${filePath}`)
      return v
    }),
  // Like fsReadFile, but a missing file resolves null instead of rejecting.
  fsReadFileIfExists: (filePath: string) => invokeFs('fs:readFile', filePath),
  // Review loads: a file over MAX_REVIEW_FILE_BYTES resolves `too-large`, unread; a binary one resolves `binary`.
  fsReadFileCapped: (filePath: string) => invokeFs('fs:readFileCapped', filePath),
  fsReadFileBytes: (filePath: string) =>
    invokeFs('fs:readFileBytes', filePath).then((v) => {
      if (v === null) throw new Error(`File not found: ${filePath}`)
      return v
    }),
  fsWriteFile: (filePath: string, content: string) => invokeFs('fs:writeFile', filePath, content),
  fsEnsureDir: (dirPath: string) => invokeFs('fs:ensureDir', dirPath),
  fsExists: (filePath: string) => invokeFs('fs:exists', filePath),
  fsCreateFile: (dirPath: string, name: string) => invokeFs('fs:createFile', { dirPath, name }),
  fsCreateDir: (dirPath: string, name: string) => invokeFs('fs:createDir', { dirPath, name }),
  fsRename: (oldPath: string, newPath: string) => invokeFs('fs:rename', { oldPath, newPath }),
  fsDuplicate: (filepath: string) => invokeFs('fs:duplicate', { filepath }),
  fsMove: (sources: string[], targetDir: string, options?: FileTransferOptions) =>
    invokeFs('fs:move', { sources, targetDir, options }),
  fsCopy: (sources: string[], targetDir: string, options?: FileTransferOptions) =>
    invokeFs('fs:copy', { sources, targetDir, options }),
  fsStageDelete: (paths: string[]) => invokeFs('fs:stageDelete', paths),
  fsRestoreStaged: (stageId: string) => invokeFs('fs:restoreStaged', stageId),
  fsFlushStaged: (stageId: string) => invokeFs('fs:flushStaged', stageId),
  fsReveal: (filepath: string) => invokeFs('fs:reveal', filepath),

  // File watcher (fs:changed push): every dir that changed in one debounce
  // window. `root` is the owning workspace root they belong to (WS19-10 multi-root).
  onFsChanged: (
    callback: (payload: { dirs: string[]; root?: string } & Partial<SpaceTag>) => void
  ): (() => void) => onIpc('fs:changed', callback),

  // Workspace search (WS29-4). Matches stream in batches; `done` ends the run.
  searchStart: (opts: SearchStartOptions) => invokeIpc('search:start', opts),
  searchCancel: (searchId: string) => invokeIpc('search:cancel', searchId),
  onSearchResults: (callback: (event: SearchResultsEvent) => void): (() => void) =>
    onIpc('search:results', callback),
  onSearchDone: (callback: (event: SearchDoneEvent) => void): (() => void) =>
    onIpc('search:done', callback),

  // File listing for command palette (CMND-02)
  fsListAllFiles: (rootDir: string) => invokeIpc('fs:listAllFiles', rootDir),

  // Recently-modified project files, newest first (WS15 — editor empty state)
  fsRecentFiles: (rootDir: string, limit?: number) => invokeIpc('fs:recentFiles', rootDir, limit)
}
