// Move, copy and staged delete for the Explorer, plus the move, trash and collision core Prose
// builds on. Electron-free so Vitest can reach it: `shell.trashItem` and the holding folder under
// userData are injected by the IPC layer.

import fs from 'fs'
import path from 'path'
import { ulid } from 'ulid'
import { FOLDER_NOT_FILE_REASON } from '../../shared/fileOps'
import type {
  FileCollisionPolicy,
  FileTransferOptions,
  FileTransferResult,
  StagedDelete
} from '../../shared/fileOps'
import { isRealPathWithinRoot, realpathOrAncestor } from '../util/pathConfinement'
import { isAlive } from './ProjectClaimRegistry'

export async function statOrNull(p: string): Promise<fs.Stats | null> {
  try {
    return await fs.promises.stat(p)
  } catch {
    // path does not exist (or is unreadable): the caller treats it as absent
    return null
  }
}

/**
 * Write `content` to `filePath` atomically: a temp file in the same directory,
 * then a rename over the target, so a crash never leaves a half-written file.
 */
export async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.promises.mkdir(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${ulid()}.tmp`)
  await fs.promises.writeFile(tmp, content, 'utf8')
  try {
    await fs.promises.rename(tmp, filePath)
  } catch (err) {
    // rename failed: don't leave the temp file behind in a git-tracked folder
    await fs.promises.rm(tmp, { force: true })
    throw err
  }
}

/** Like `statOrNull`, but a symlink (even a dangling one) counts as present. */
async function lstatOrNull(p: string): Promise<fs.Stats | null> {
  try {
    return await fs.promises.lstat(p)
  } catch {
    // nothing at this path: the caller treats it as absent
    return null
  }
}

/** The view the user refreshes after a stale-tree error. */
export const EXPLORER = 'the Explorer'

/** A file-system error as a sentence that says what to do next. */
export function describeFsError(
  err: unknown,
  name: string,
  dir: string,
  view = 'the navigator'
): Error {
  const code = (err as NodeJS.ErrnoException | null)?.code
  const where = path.basename(dir) || dir
  switch (code) {
    case 'EEXIST':
    case 'ENOTEMPTY':
      return new Error(
        `"${name}" already exists in ${where}. Pick another name, or rename the existing one first.`
      )
    case 'EACCES':
    case 'EPERM':
      return new Error(`Permission denied in ${where}. Check the folder's permissions and retry.`)
    case 'EXDEV':
      return new Error(
        `"${name}" can't move across drives. Move it with your file manager instead.`
      )
    case 'ENOENT':
      return new Error(`"${name}" or its folder no longer exists. Refresh ${view} and retry.`)
    case 'EISDIR':
      return new Error(`"${name}" ${FOLDER_NOT_FILE_REASON} Pick a file instead.`)
    default:
      return err instanceof Error ? err : new Error(String(err))
  }
}

function isInside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent + path.sep)
}

/** `abs` with its folder's symlinks resolved but not its own, so a link is itself. */
function realEntryPath(abs: string): string {
  return path.join(realpathOrAncestor(path.dirname(abs)) ?? path.dirname(abs), path.basename(abs))
}

/**
 * Throw unless `srcAbs` can be renamed to `dstAbs`: not into itself, the
 * destination folder exists, and nothing else already has the name. The same
 * inode under the new name is a case-only rename on a case-insensitive
 * filesystem, which is allowed.
 */
export async function assertMovable(
  srcAbs: string,
  dstAbs: string,
  view = 'the navigator'
): Promise<void> {
  const realDstDir = realpathOrAncestor(path.dirname(dstAbs)) ?? path.dirname(dstAbs)
  if (isInside(realDstDir, realEntryPath(srcAbs))) {
    throw new Error(`Can't move "${path.basename(srcAbs)}" into itself.`)
  }
  if (!(await statOrNull(path.dirname(dstAbs)))?.isDirectory()) {
    throw new Error(`The destination folder no longer exists. Refresh ${view} and retry.`)
  }
  const [existing, src] = await Promise.all([lstatOrNull(dstAbs), lstatOrNull(srcAbs)])
  if (existing && !(src && sameEntry(existing, src))) {
    throw describeFsError({ code: 'EEXIST' }, path.basename(dstAbs), path.dirname(dstAbs))
  }
}

export async function renameEntry(srcAbs: string, dstAbs: string): Promise<void> {
  try {
    await fs.promises.rename(srcAbs, dstAbs)
  } catch (err) {
    throw describeFsError(err, path.basename(dstAbs), path.dirname(dstAbs))
  }
}

/** Send `abs` to the OS trash, with `remedy` closing the error when there's no trash. */
export async function trashPath(
  abs: string,
  trashItem: (abs: string) => Promise<void>,
  remedy = 'Your system may not have a trash.'
): Promise<void> {
  try {
    await trashItem(abs)
  } catch (err) {
    throw new Error(
      `Couldn't move "${path.basename(abs)}" to the trash: ${err instanceof Error ? err.message : String(err)}. ${remedy}`
    )
  }
}

/** The fs:duplicate name for `name` in `dir`: the first free `base_001.ext`. */
export async function freeSiblingName(
  dir: string,
  name: string,
  taken?: Set<string>
): Promise<string> {
  const ext = path.extname(name)
  const base = path.basename(name, ext)
  for (let n = 1; ; n++) {
    const candidate = `${base}_${String(n).padStart(3, '0')}${ext}`
    if (!taken?.has(candidate) && !(await lstatOrNull(path.join(dir, candidate)))) return candidate
  }
}

/** The copy is complete, but removing the source failed and may have taken part of it. */
class SourceRemovalError extends Error {
  readonly code: string | undefined

  constructor(cause: unknown) {
    super(errorText(cause), { cause })
    this.code = (cause as NodeJS.ErrnoException | null)?.code
  }
}

/** Rename, falling back to copy + remove when the two paths are on different drives. */
async function moveAcrossDevices(from: string, to: string): Promise<void> {
  try {
    await fs.promises.rename(from, to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    await fs.promises.cp(from, to, {
      recursive: true,
      errorOnExist: true,
      force: false,
      preserveTimestamps: true,
      verbatimSymlinks: true
    })
    try {
      await fs.promises.rm(from, { recursive: true, force: true })
    } catch (rmErr) {
      throw new SourceRemovalError(rmErr)
    }
  }
}

function topLevel(paths: string[]): string[] {
  const resolved = [...new Set(paths.map((p) => path.resolve(p)))]
  return resolved.filter((p) => !resolved.some((other) => other !== p && isInside(p, other)))
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export interface FileOpsDeps {
  /** Folders this window may write under. */
  roots: () => string[]
  /** Holding folder for staged deletes, `userData/explorer-trash`. */
  trashDir: string
  /** `shell.trashItem`. */
  trashItem: (abs: string) => Promise<void>
}

interface StageManifest {
  /** The process that staged it; a live owner keeps its stages out of the startup sweep. */
  pid: number
  /** `staged` is relative to the stage folder: `<index>/<basename>`. */
  entries: { origin: string; staged: string }[]
}

interface Step {
  from: string
  to: string
  replace: boolean
}

const MANIFEST = 'manifest.json'
const STAGE_ID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/
/** A stage folder with no manifest yet may be mid-write by another instance. */
const UNMANIFESTED_GRACE_MS = 60_000

export class FileOpsService {
  constructor(private readonly deps: FileOpsDeps) {}

  /**
   * Move `sources` into `targetDir`, which must be in the same workspace folder
   * as every source. A source already in `targetDir` is left alone. With the
   * default `fail` policy a name clash changes nothing and lists the names.
   */
  async move(
    sources: string[],
    targetDir: string,
    options: FileTransferOptions = {}
  ): Promise<FileTransferResult> {
    const target = path.resolve(targetDir)
    const targetRoot = await this.folderRoot(target)
    const realTarget = realpathOrAncestor(target) ?? target
    const items: string[] = []
    for (const src of topLevel(sources)) {
      const name = path.basename(src)
      if (this.entryRoot(src) !== targetRoot) {
        throw new Error(
          `Can't move "${name}" to another workspace folder. Copy it there instead, then delete the original.`
        )
      }
      if (!(await lstatOrNull(src))) {
        throw new Error(`"${name}" no longer exists. Refresh the Explorer and retry.`)
      }
      if (isInside(realTarget, realEntryPath(src))) {
        throw new Error(`Can't move "${name}" into itself.`)
      }
      if (path.join(target, name) !== src) items.push(src)
    }
    const plan = await this.plan(items, target, options.onCollision ?? 'fail', 'move')
    if (plan.conflicts.length) return { done: [], skipped: [], conflicts: plan.conflicts }

    return this.run(plan.steps, plan.skipped, 'move', async ({ from, to, replace }) => {
      if (replace) await trashPath(to, this.deps.trashItem)
      else await assertMovable(from, to, EXPLORER)
      try {
        await moveAcrossDevices(from, to)
      } catch (err) {
        throw describeFsError(err, path.basename(to), target, EXPLORER)
      }
    })
  }

  /**
   * Copy `sources` into `targetDir`. Sources may come from any workspace folder or from outside
   * the workspace (an OS drop-in); only the target is confined. Copying into its own folder
   * clashes with itself, so `keepBoth` there makes a duplicate.
   */
  async copy(
    sources: string[],
    targetDir: string,
    options: FileTransferOptions = {}
  ): Promise<FileTransferResult> {
    const target = path.resolve(targetDir)
    await this.folderRoot(target)
    const realTarget = realpathOrAncestor(target) ?? target
    const items = topLevel(sources)
    for (const src of items) {
      const name = path.basename(src)
      if (!(await lstatOrNull(src)))
        throw new Error(`"${name}" no longer exists. Check it and retry.`)
      if (isInside(realTarget, realEntryPath(src))) {
        throw new Error(`Can't copy "${name}" into itself. Pick a folder outside it.`)
      }
    }
    const plan = await this.plan(items, target, options.onCollision ?? 'fail', 'copy')
    if (plan.conflicts.length) return { done: [], skipped: [], conflicts: plan.conflicts }

    return this.run(plan.steps, plan.skipped, 'copy', async ({ from, to, replace }) => {
      if (replace) await trashPath(to, this.deps.trashItem)
      try {
        await fs.promises.cp(from, to, {
          recursive: true,
          errorOnExist: true,
          force: false,
          preserveTimestamps: true,
          verbatimSymlinks: true
        })
      } catch (err) {
        throw describeFsError(err, path.basename(to), target, EXPLORER)
      }
    })
  }

  /**
   * Move `paths` into a fresh stage folder in the holding area, recording where
   * each came from. All or nothing: a failure puts back what already moved.
   */
  async stageDelete(paths: string[]): Promise<StagedDelete> {
    const sources = topLevel(paths)
    if (sources.length === 0) throw new Error('Nothing to delete.')
    for (const src of sources) {
      this.entryRoot(src)
      if (!(await lstatOrNull(src))) {
        throw new Error(`"${path.basename(src)}" no longer exists. It may already be deleted.`)
      }
    }
    const stageId = ulid()
    const dir = path.join(this.deps.trashDir, stageId)
    const manifest: StageManifest = {
      pid: process.pid,
      entries: sources.map((origin, i) => ({
        origin,
        staged: path.join(String(i), path.basename(origin))
      }))
    }
    try {
      await fs.promises.mkdir(dir, { recursive: true })
      await writeManifest(dir, manifest)
    } catch (err) {
      throw new Error(
        `Couldn't prepare the delete in ${this.deps.trashDir}: ${errorText(err)}. Nothing was deleted; check that folder's permissions.`
      )
    }

    const moved: StageManifest['entries'] = []
    for (const entry of manifest.entries) {
      const staged = path.join(dir, entry.staged)
      try {
        await fs.promises.mkdir(path.dirname(staged))
        await moveAcrossDevices(entry.origin, staged)
        moved.push(entry)
      } catch (err) {
        const stuck: string[] = []
        if (err instanceof SourceRemovalError) {
          try {
            // `force: false` skips what is still there, so only the removed files come back.
            await fs.promises.cp(staged, entry.origin, {
              recursive: true,
              force: false,
              preserveTimestamps: true,
              verbatimSymlinks: true
            })
          } catch {
            // surfaced: the stage is kept and named in the error thrown below
            stuck.push(entry.origin)
          }
        }
        for (const done of moved.reverse()) {
          try {
            await moveAcrossDevices(path.join(dir, done.staged), done.origin)
          } catch {
            // surfaced: collected in `stuck` and named in the error thrown below
            stuck.push(done.origin)
          }
        }
        if (stuck.length === 0) await fs.promises.rm(dir, { recursive: true, force: true })
        const failed = describeFsError(
          err,
          path.basename(entry.origin),
          path.dirname(entry.origin),
          EXPLORER
        ).message
        throw new Error(
          stuck.length === 0
            ? `Couldn't delete "${path.basename(entry.origin)}": ${failed} Nothing was deleted.`
            : `Couldn't delete "${path.basename(entry.origin)}": ${failed} ${stuck.length} item(s) couldn't be put back and are in ${dir}.`
        )
      }
    }
    return { stageId, paths: sources }
  }

  /**
   * Move a stage's entries back where they came from. Refuses up front if any
   * original path is taken again, so an undo never overwrites.
   */
  async restoreStaged(stageId: string): Promise<string[]> {
    const dir = this.stageDir(stageId)
    const manifest = await readManifest(dir)
    if (!manifest) {
      throw new Error("That delete can't be undone any more: it has already gone to the trash.")
    }
    const present = await Promise.all(manifest.entries.map((e) => lstatOrNull(e.origin)))
    const taken = manifest.entries.filter((_, i) => present[i])
    if (taken.length) {
      const names = taken.map((e) => `"${path.basename(e.origin)}"`).join(', ')
      throw new Error(
        `Can't undo the delete: ${names} exists again. Rename or move it aside, then undo again.`
      )
    }
    for (const entry of manifest.entries) this.entryRoot(entry.origin)

    const restored: string[] = []
    const remaining = [...manifest.entries]
    while (remaining.length) {
      const entry = remaining[0]
      try {
        await fs.promises.mkdir(path.dirname(entry.origin), { recursive: true })
        await moveAcrossDevices(path.join(dir, entry.staged), entry.origin)
      } catch (err) {
        await writeManifest(dir, { ...manifest, entries: remaining })
        throw new Error(
          `Couldn't restore "${path.basename(entry.origin)}": ${describeFsError(err, path.basename(entry.origin), path.dirname(entry.origin), EXPLORER).message} Undo again to retry.`
        )
      }
      restored.push(entry.origin)
      remaining.shift()
    }
    await fs.promises.rm(dir, { recursive: true, force: true })
    return restored
  }

  /** Send a stage's entries to the OS trash. A stage that is already gone is a no-op. */
  async flushStaged(stageId: string): Promise<void> {
    const dir = this.stageDir(stageId)
    if (!(await lstatOrNull(dir))) return
    for (const slot of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (!slot.isDirectory()) continue
      const slotDir = path.join(dir, slot.name)
      for (const name of await fs.promises.readdir(slotDir)) {
        await trashPath(
          path.join(slotDir, name),
          this.deps.trashItem,
          `It is kept in ${slotDir}; Kleron retries at next launch, or delete it from there.`
        )
      }
    }
    await fs.promises.rm(dir, { recursive: true, force: true })
  }

  /**
   * Flush stages in the holding area: this process's own (`own`, on quit), or
   * the ones whose owning process is gone (`orphaned`, the startup sweep).
   * Best-effort: a stage that fails stays for the next sweep.
   */
  async flushAll(which: 'own' | 'orphaned'): Promise<void> {
    let ids: string[]
    try {
      ids = (await fs.promises.readdir(this.deps.trashDir)).filter((id) => STAGE_ID_RE.test(id))
    } catch {
      // no holding area yet (nothing was ever staged): nothing to flush
      return
    }
    for (const id of ids) {
      const dir = path.join(this.deps.trashDir, id)
      const manifest = await readManifest(dir)
      const owned = manifest?.pid === process.pid
      if (which === 'own' && !owned) continue
      if (which === 'orphaned') {
        if (manifest ? isAlive(manifest.pid) : await isFresh(dir)) continue
      }
      try {
        await this.flushStaged(id)
      } catch (err) {
        console.warn(`[fileOps] couldn't flush staged delete ${id}: ${errorText(err)}`)
      }
    }
  }

  /**
   * Resolve collisions for `items` going into `target`. With `fail`, every clash
   * (including two sources with one name) is listed and no steps run.
   */
  private async plan(
    items: string[],
    target: string,
    policy: FileCollisionPolicy,
    op: 'move' | 'copy'
  ): Promise<{ steps: Step[]; skipped: string[]; conflicts: string[] }> {
    const steps: Step[] = []
    const skipped: string[] = []
    const conflicts: string[] = []
    const claimed = new Set<string>()
    for (const from of items) {
      const name = path.basename(from)
      let to = path.join(target, name)
      const existing = await lstatOrNull(to)
      // The source itself under this name: its own folder, or a case variant of it.
      const isSelf = !!existing && sameEntry(existing, await fs.promises.lstat(from))
      const clash = claimed.has(name) || (!!existing && !(op === 'move' && isSelf))
      let replace = false
      if (clash) {
        if (policy === 'fail') {
          conflicts.push(name)
          continue
        }
        if (policy === 'skip' || (policy === 'replace' && isSelf)) {
          skipped.push(from)
          continue
        }
        if (policy === 'keepBoth') {
          to = path.join(target, await freeSiblingName(target, name, claimed))
        } else if (claimed.has(name)) {
          throw new Error(`Two of the items are named "${name}". Rename one, then retry.`)
        } else if (isInside(realEntryPath(from), realEntryPath(to))) {
          throw new Error(`Can't replace "${name}" with something inside it.`)
        } else {
          replace = true
        }
      }
      claimed.add(path.basename(to))
      steps.push({ from, to, replace })
    }
    return { steps, skipped, conflicts }
  }

  /** Run the steps in order; a failure names how many already went through. */
  private async run(
    steps: Step[],
    skipped: string[],
    op: 'move' | 'copy',
    step: (s: Step) => Promise<void>
  ): Promise<FileTransferResult> {
    const done: FileTransferResult['done'] = []
    for (const s of steps) {
      try {
        await step(s)
      } catch (err) {
        const verb = op === 'move' ? 'Moved' : 'Copied'
        throw new Error(
          done.length
            ? `${verb} ${done.length} of ${steps.length}. ${errorText(err)}`
            : errorText(err)
        )
      }
      done.push({ from: s.from, to: s.to })
    }
    return { done, skipped, conflicts: [] }
  }

  /** The workspace folder containing `abs`; nested roots resolve to the innermost. */
  private rootContaining(abs: string): string | null {
    const roots = this.deps.roots().map((r) => path.resolve(r))
    const matches = roots.filter((r) => isRealPathWithinRoot(r, abs))
    return matches.sort((a, b) => b.length - a.length)[0] ?? null
  }

  /** The root of a folder that receives entries; it must be a real folder in the workspace. */
  private async folderRoot(dir: string): Promise<string> {
    const root = this.rootContaining(dir)
    if (!root) {
      throw new Error(
        `"${path.basename(dir) || dir}" is outside the workspace. Pick a folder in it.`
      )
    }
    if (!(await statOrNull(dir))?.isDirectory()) {
      throw new Error(`The destination folder no longer exists. Refresh the Explorer and retry.`)
    }
    return root
  }

  /**
   * The root of an entry being moved or deleted. Its folder is confined rather
   * than the entry, so a symlink pointing out of the workspace can still be
   * moved or deleted itself.
   */
  private entryRoot(abs: string): string {
    if (this.deps.roots().some((r) => path.resolve(r) === abs)) {
      throw new Error(
        `"${path.basename(abs)}" is a workspace folder. Remove it from the workspace instead.`
      )
    }
    const root = this.rootContaining(path.dirname(abs))
    if (!root || path.basename(abs) === '..') {
      throw new Error(`"${path.basename(abs)}" is outside the workspace, so Kleron won't touch it.`)
    }
    return root
  }

  private stageDir(stageId: string): string {
    if (!STAGE_ID_RE.test(stageId)) throw new Error(`"${stageId}" isn't a staged delete.`)
    return path.join(this.deps.trashDir, stageId)
  }
}

function sameEntry(a: fs.Stats, b: fs.Stats): boolean {
  return a.ino === b.ino && a.dev === b.dev
}

async function isFresh(dir: string): Promise<boolean> {
  const stat = await statOrNull(dir)
  return !!stat && Date.now() - stat.mtimeMs < UNMANIFESTED_GRACE_MS
}

async function writeManifest(dir: string, manifest: StageManifest): Promise<void> {
  await fs.promises.writeFile(path.join(dir, MANIFEST), JSON.stringify(manifest), 'utf8')
}

async function readManifest(dir: string): Promise<StageManifest | null> {
  try {
    const raw = await fs.promises.readFile(path.join(dir, MANIFEST), 'utf8')
    const parsed = JSON.parse(raw) as StageManifest
    return typeof parsed?.pid === 'number' && Array.isArray(parsed.entries) ? parsed : null
  } catch {
    // manifest missing or corrupt: the stage is treated as unowned
    return null
  }
}
