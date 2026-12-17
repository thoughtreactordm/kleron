// =============================================================================
// Workspace search — one ripgrep process per open folder (WS29-4)
// =============================================================================
// The bundled `rg` ships in a per-platform optional package. A packaged app
// keeps that binary under `app.asar.unpacked` because a child process cannot
// exec a file that lives inside the archive. When the package isn't there,
// `rg` on PATH is the fallback.
// =============================================================================

import { isWindows } from '@shared/platform'
import { spawn, type ChildProcess } from '../../platform/process'
import { randomUUID } from 'crypto'
import { createRequire } from 'module'
import path from 'path'
import type { WebContents } from 'electron'
import { isExecutableFile, resolveExecutable } from '../../platform'
import { unpackedPath } from '../lsp/serverPaths'
import { getWorkspace } from '../projectState'
import { settingsService } from '../SettingsService'
import type { SearchDoneEvent, SearchMatch, SearchStartOptions } from '../../../shared/search'
import { buildRipgrepArgs, RipgrepJsonParser } from './ripgrepArgs'

const nodeRequire = createRequire(__filename)

const DEFAULT_MAX_RESULTS = 2000
const FLUSH_INTERVAL_MS = 50
const FLUSH_BATCH = 100
const STDERR_LIMIT = 4000

const MISSING_RIPGREP =
  "Ripgrep isn't available. Reinstall Kleron so the bundled rg is included, " +
  'or install rg and put it on PATH.'

export interface SearchSpawnOptions {
  cwd: string
}

export type SearchSpawn = (
  command: string,
  args: string[],
  options: SearchSpawnOptions
) => ChildProcess

export interface WorkspaceRoot {
  id: string
  path: string
}

export interface SearchServiceDeps {
  spawn: SearchSpawn
  roots: () => WorkspaceRoot[]
  maxResults: () => number
  resolveBinary: () => string | null
  now: () => number
}

interface ActiveSearch {
  id: string
  windowId: number
  sender: WebContents
  onDestroyed: () => void
  children: ChildProcess[]
  /** True while `start` is still spawning, so an early exit can't finish the run. */
  spawning: boolean
  remaining: number
  cancelled: boolean
  truncated: boolean
  finished: boolean
  error?: string
  stderr: string
  matchCount: number
  maxResults: number
  files: Set<string>
  pending: SearchMatch[]
  flushTimer: ReturnType<typeof setTimeout> | null
  started: number
}

/**
 * Bundled rg, rewritten out of `app.asar` when the path points into the
 * archive, then a system `rg`. Null when neither can be executed.
 */
export function resolveRipgrepBinary(): string | null {
  const bin = isWindows() ? 'rg.exe' : 'rg'
  const spec = `@vscode/ripgrep-${process.platform}-${process.arch}/bin/${bin}`
  try {
    const unpacked = unpackedPath(nodeRequire.resolve(spec))
    if (isExecutableFile(unpacked)) return unpacked
  } catch {
    // Optional platform package isn't installed. PATH is the other place rg lives.
  }
  return resolveExecutable('rg')
}

/** Available workspace folders — the same set Prose pins against. */
export function workspaceSearchRoots(): WorkspaceRoot[] {
  const ws = getWorkspace()
  if (!ws) return []
  return ws.folders
    .filter((folder) => folder.available)
    .map((folder) => ({ id: folder.id, path: folder.path }))
}

function configuredMaxResults(): number {
  const value = settingsService.get('explorer.search.maxResults')
  return positiveInt(value) ?? DEFAULT_MAX_RESULTS
}

function positiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null
}

function defaultSpawn(command: string, args: string[], options: SearchSpawnOptions): ChildProcess {
  return spawn(command, args, {
    cwd: options.cwd,
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

const defaultDeps: SearchServiceDeps = {
  spawn: defaultSpawn,
  roots: workspaceSearchRoots,
  maxResults: configuredMaxResults,
  resolveBinary: resolveRipgrepBinary,
  now: () => Date.now()
}

export class SearchService {
  private readonly deps: SearchServiceDeps
  private readonly byId = new Map<string, ActiveSearch>()
  private readonly byWindow = new Map<number, string>()

  constructor(deps?: Partial<SearchServiceDeps>) {
    this.deps = { ...defaultDeps, ...deps }
  }

  /**
   * Start a search and return its id. A window has one live search: starting
   * another cancels the previous one first.
   */
  start(opts: SearchStartOptions, sender: WebContents): string {
    const previous = this.byWindow.get(sender.id)
    if (previous) this.cancel(previous)

    const id = randomUUID()
    if (sender.isDestroyed()) return id

    const search = this.begin(id, opts, sender)
    this.byId.set(id, search)
    this.byWindow.set(sender.id, id)

    const binary = this.deps.resolveBinary()
    if (!binary) {
      search.error = MISSING_RIPGREP
      this.finish(search)
      return id
    }

    const roots = this.deps.roots()
    if (roots.length === 0) {
      this.finish(search)
      return id
    }

    const args = buildRipgrepArgs(opts)
    search.spawning = true
    for (const root of roots) {
      if (search.finished) break
      try {
        const child = this.deps.spawn(binary, args, { cwd: root.path })
        search.children.push(child)
        search.remaining += 1
        this.attach(search, child, root)
      } catch (err) {
        // surfaced: stored on the search and reported to the renderer when it finishes
        search.error ??= err instanceof Error ? err.message : String(err)
      }
    }
    search.spawning = false
    if (!search.finished && search.remaining === 0) this.finish(search)
    return id
  }

  /** Kill the search and report it finished with `cancelled: true`. */
  cancel(searchId: string): void {
    const search = this.byId.get(searchId)
    if (!search || search.finished) return
    search.cancelled = true
    this.killChildren(search)
    if (!search.finished) this.finish(search)
  }

  /** Quit path: cancel every window's search. */
  disposeAll(): void {
    for (const id of [...this.byId.keys()]) this.cancel(id)
  }

  private begin(id: string, opts: SearchStartOptions, sender: WebContents): ActiveSearch {
    const search: ActiveSearch = {
      id,
      windowId: sender.id,
      sender,
      onDestroyed: () => this.cancel(id),
      children: [],
      spawning: false,
      remaining: 0,
      cancelled: false,
      truncated: false,
      finished: false,
      stderr: '',
      matchCount: 0,
      maxResults:
        positiveInt(opts.maxResults) ?? positiveInt(this.deps.maxResults()) ?? DEFAULT_MAX_RESULTS,
      files: new Set(),
      pending: [],
      flushTimer: null,
      started: this.deps.now()
    }
    sender.once('destroyed', search.onDestroyed)
    return search
  }

  private attach(search: ActiveSearch, child: ChildProcess, root: WorkspaceRoot): void {
    const parser = new RipgrepJsonParser((parsed) => {
      const located = locate(root.path, parsed.path)
      this.noteMatch(search, {
        rootId: root.id,
        rootPath: root.path,
        file: located.file,
        absPath: located.absPath,
        line: parsed.line,
        column: parsed.column,
        preview: parsed.preview,
        ranges: parsed.ranges
      })
    })

    let settled = false
    const settle = (code: number | null): void => {
      if (settled) return
      settled = true
      parser.end()
      this.onChildDone(search, code)
    }

    const stdout = child.stdout
    const stderr = child.stderr
    if (!stdout || !stderr) {
      if (!search.finished) search.error ??= 'ripgrep produced no output stream.'
      settle(null)
      return
    }

    stdout.setEncoding('utf8')
    stderr.setEncoding('utf8')
    stdout.on('data', (chunk: string) => {
      if (!search.finished) parser.push(chunk)
    })
    stderr.on('data', (chunk: string) => {
      if (search.stderr.length >= STDERR_LIMIT) return
      search.stderr += chunk.slice(0, STDERR_LIMIT - search.stderr.length)
    })
    child.on('error', (err: Error) => {
      if (!search.finished) search.error ??= `Couldn't run ripgrep: ${err.message}`
      settle(null)
    })
    child.on('close', (code) => settle(code))
  }

  private noteMatch(search: ActiveSearch, match: SearchMatch): void {
    if (search.cancelled || search.truncated || search.finished) return
    if (search.matchCount >= search.maxResults) return
    search.pending.push(match)
    search.matchCount += 1
    search.files.add(`${match.rootId}\0${match.file}`)
    if (search.matchCount >= search.maxResults) {
      search.truncated = true
      this.flush(search)
      this.killChildren(search)
      return
    }
    if (search.pending.length >= FLUSH_BATCH) this.flush(search)
    else this.armFlush(search)
  }

  private armFlush(search: ActiveSearch): void {
    if (search.flushTimer || search.finished) return
    search.flushTimer = setTimeout(() => {
      search.flushTimer = null
      this.flush(search)
    }, FLUSH_INTERVAL_MS)
  }

  private flush(search: ActiveSearch): void {
    if (search.flushTimer) {
      clearTimeout(search.flushTimer)
      search.flushTimer = null
    }
    if (search.pending.length === 0 || search.sender.isDestroyed()) {
      search.pending = []
      return
    }
    const matches = search.pending
    search.pending = []
    search.sender.send('search:results', { searchId: search.id, matches })
  }

  private onChildDone(search: ActiveSearch, code: number | null): void {
    if (search.finished) return
    // Exit 1 is "no matches". A kill we asked for is not a failure either.
    if (!search.cancelled && !search.truncated && code !== 0 && code !== 1) {
      const detail = search.stderr.trim().split('\n')[0]?.slice(0, 300)
      search.error ??= detail || `ripgrep exited with code ${code ?? 'unknown'}`
    }
    search.remaining -= 1
    if (!search.spawning && search.remaining <= 0) this.finish(search)
  }

  private killChildren(search: ActiveSearch): void {
    for (const child of search.children) {
      if (child.killed || child.exitCode !== null) continue
      try {
        child.kill()
      } catch {
        // Already gone.
      }
    }
  }

  private finish(search: ActiveSearch): void {
    if (search.finished) return
    search.finished = true
    this.flush(search)
    this.byId.delete(search.id)
    if (this.byWindow.get(search.windowId) === search.id) this.byWindow.delete(search.windowId)
    if (!search.sender.isDestroyed()) {
      search.sender.removeListener('destroyed', search.onDestroyed)
    }
    const event: SearchDoneEvent = {
      searchId: search.id,
      truncated: search.truncated,
      cancelled: search.cancelled,
      ...(search.error && { error: search.error }),
      stats: {
        matches: search.matchCount,
        files: search.files.size,
        durationMs: Math.max(0, this.deps.now() - search.started)
      }
    }
    if (!search.sender.isDestroyed()) search.sender.send('search:done', event)
  }
}

function locate(rootPath: string, reported: string): { file: string; absPath: string } {
  const absPath = path.resolve(rootPath, reported)
  const rel = path.relative(rootPath, absPath)
  return { file: rel.split(/[/\\]/).join('/'), absPath }
}

export const searchService = new SearchService()
