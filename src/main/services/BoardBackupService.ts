// =============================================================================
// BoardBackupService — git-immune local board mirror & auto-recovery
// =============================================================================
// Protects locally-excluded Kanban boards (`.git/info/exclude` or `.gitignore`)
// from git's ignored-file clobber/delete trap:
//   When a project previously tracked `.kleron/board*` in git and later ran
//   `git rm --cached` + `.git/info/exclude`, checking out any older branch
//   silently overwrites ignored board files with the old tracked copies, and
//   switching back deletes `.kleron/board.json`, `.kleron/workstreams.json`,
//   and every previously-tracked card off disk.
//
// Defense in depth:
//   1. Live incremental mirror in `<userData>/board-mirrors/<hash>/` — outside
//      any git working tree, so git can never overwrite or delete it.
//   2. Anti-clobber guard — never overwrites a healthy mirror with a wiped or
//      stale-branch state.
//   3. `detectAndHealGitWipe(pmRoot)` — restores missing `board.json`,
//      `workstreams.json`, and git-wiped cards on watcher events, git HEAD
//      changes, or board reads.
//   4. `withLocalBoardPreserved(cwd, fn)` — wraps Kleron-driven git checkout /
//      merge / pull / rebase / discard operations to preserve local board files.
//
// Electron-free: main wires `setBoardMirrorBaseDirResolver` at startup.
// =============================================================================

import { createHash } from 'crypto'
import { execFile } from '../platform/process'
import fsSync from 'fs'
import fs from 'fs/promises'
import path from 'path'
import { promisify } from 'util'
import {
  KANBAN_BOARD_FILE,
  KANBAN_CARDS_DIR,
  KLERON_DIR,
  WORKSTREAMS_FILE
} from '../../shared/kanban'
import { atomicWriteFile, statOrNull } from './fileOps'
import { createKeyedSerial } from '../util/serialByKey'
import { listTrackedBoardFiles, probeKanbanGitStatus } from '../util/workspaceFiles'

const execFileAsync = promisify(execFile)

const META_FILE = 'meta.json'
const serialByRoot = createKeyedSerial()

export interface BoardMirrorMeta {
  pmRoot: string
  updatedAt: string
  headSha: string | null
  localOnly: boolean
  hasBoard: boolean
  hasWorkstreams: boolean
  cardCount: number
}

export interface BoardHealResult {
  healed: boolean
  restoredBoard: boolean
  restoredWorkstreams: boolean
  restoredCards: number
}

let mirrorBaseDirResolver: () => string | null = () => null

/** Wire the `<userData>/board-mirrors` base directory from main process startup. */
export function setBoardMirrorBaseDirResolver(resolver: () => string | null): void {
  mirrorBaseDirResolver = resolver
}

function normalizeRootKey(pmRoot: string): string {
  const resolved = path.resolve(pmRoot)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Deterministic mirror directory under `<userData>/board-mirrors/<hash>`, or null if unconfigured. */
export function mirrorDirFor(pmRoot: string): string | null {
  const base = mirrorBaseDirResolver()
  if (!base) return null
  const hash = createHash('sha256').update(normalizeRootKey(pmRoot)).digest('hex').slice(0, 16)
  return path.join(base, hash)
}

async function readGitHeadSha(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd })
    return stdout.trim() || null
  } catch {
    // Not a git repo or unborn HEAD — no SHA to track.
    return null
  }
}

async function listMdFiles(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((f) => f.endsWith('.md'))
  } catch {
    // Directory doesn't exist yet.
    return []
  }
}

async function readMeta(mirrorDir: string): Promise<BoardMirrorMeta | null> {
  try {
    const raw = await fs.readFile(path.join(mirrorDir, META_FILE), 'utf8')
    return JSON.parse(raw) as BoardMirrorMeta
  } catch {
    // Mirror not created yet or unreadable meta.
    return null
  }
}

function readMetaSync(mirrorDir: string): BoardMirrorMeta | null {
  try {
    const raw = fsSync.readFileSync(path.join(mirrorDir, META_FILE), 'utf8')
    return JSON.parse(raw) as BoardMirrorMeta
  } catch {
    // Mirror not created yet.
    return null
  }
}

async function writeMeta(mirrorDir: string, meta: BoardMirrorMeta): Promise<void> {
  await atomicWriteFile(path.join(mirrorDir, META_FILE), JSON.stringify(meta, null, 2) + '\n')
}

function atomicWriteSync(filePath: string, content: string): void {
  const dir = path.dirname(filePath)
  fsSync.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`)
  fsSync.writeFileSync(tmp, content, 'utf8')
  fsSync.renameSync(tmp, filePath)
}

/**
 * Snapshot `<pmRoot>/.kleron/` board state into the git-immune mirror.
 * Refuses to clobber a healthier existing mirror (e.g. if git just wiped
 * `board.json`, `workstreams.json`, or a batch of cards, or if the user
 * temporarily checked out an older branch where board files are git-tracked).
 */
export async function snapshotBoard(pmRoot: string, opts?: { force?: boolean }): Promise<boolean> {
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir || !fsSync.existsSync(pmRoot)) return false

  return serialByRoot(pmRoot, async () => {
    if (!fsSync.existsSync(pmRoot)) return false
    const kleronDir = path.join(pmRoot, KLERON_DIR)
    const diskBoardPath = path.join(kleronDir, KANBAN_BOARD_FILE)
    const diskWsPath = path.join(kleronDir, WORKSTREAMS_FILE)
    const diskCardsDir = path.join(kleronDir, KANBAN_CARDS_DIR)

    const [hasBoard, hasWorkstreams, cardFiles, existingMeta, gitStatus, headSha] =
      await Promise.all([
        statOrNull(diskBoardPath).then((s) => s !== null),
        statOrNull(diskWsPath).then((s) => s !== null),
        listMdFiles(diskCardsDir),
        readMeta(mirrorDir),
        probeKanbanGitStatus(pmRoot),
        readGitHeadSha(pmRoot)
      ])

    const localOnly = !gitStatus.inGitRepo || gitStatus.trackedFiles.length === 0

    // Never mirror an empty/uninitialized folder.
    if (!hasBoard && !hasWorkstreams && cardFiles.length === 0) {
      return false
    }

    if (!opts?.force && existingMeta) {
      // If user temporarily switched to an old branch that still tracks `.kleron/board*`,
      // preserve the local-only mirror untouched so switching back restores it cleanly.
      if (existingMeta.localOnly && !localOnly) {
        return false
      }
      // Anti-clobber: never overwrite a healthy mirror with missing board/workstreams
      // or an abrupt bulk drop of cards (classic git checkout wipe).
      if (existingMeta.hasBoard && !hasBoard) return false
      if (existingMeta.hasWorkstreams && !hasWorkstreams) return false
      const dropped = existingMeta.cardCount - cardFiles.length
      if (
        existingMeta.cardCount >= 4 &&
        dropped >= 3 &&
        cardFiles.length < existingMeta.cardCount * 0.6
      ) {
        return false
      }
    }

    const mirrorCardsDir = path.join(mirrorDir, KANBAN_CARDS_DIR)
    await fs.mkdir(mirrorCardsDir, { recursive: true })

    if (hasBoard) {
      const content = await fs.readFile(diskBoardPath, 'utf8')
      await atomicWriteFile(path.join(mirrorDir, KANBAN_BOARD_FILE), content)
    }
    if (hasWorkstreams) {
      const content = await fs.readFile(diskWsPath, 'utf8')
      await atomicWriteFile(path.join(mirrorDir, WORKSTREAMS_FILE), content)
    }

    const diskSet = new Set(cardFiles)
    await Promise.all(
      cardFiles.map(async (file) => {
        const content = await fs.readFile(path.join(diskCardsDir, file), 'utf8')
        await atomicWriteFile(path.join(mirrorCardsDir, file), content)
      })
    )

    // Prune cards removed intentionally when mirroring a healthy state.
    const existingMirrorCards = await listMdFiles(mirrorCardsDir)
    await Promise.all(
      existingMirrorCards
        .filter((f) => !diskSet.has(f))
        .map((f) =>
          fs.rm(path.join(mirrorCardsDir, f), { force: true }).catch(() => {
            // Already removed by a concurrent write.
          })
        )
    )

    await writeMeta(mirrorDir, {
      pmRoot: path.resolve(pmRoot),
      updatedAt: new Date().toISOString(),
      headSha,
      localOnly,
      hasBoard,
      hasWorkstreams,
      cardCount: cardFiles.length
    })
    return true
  })
}

/** Incrementally mirror an intentional `board.json` write from KanbanService. */
export async function mirrorWriteBoard(pmRoot: string, content: string): Promise<void> {
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return
  try {
    await serialByRoot(pmRoot, async () => {
      await fs.mkdir(mirrorDir, { recursive: true })
      await atomicWriteFile(path.join(mirrorDir, KANBAN_BOARD_FILE), content)
      const [prev, headSha, cardFiles, tracked] = await Promise.all([
        readMeta(mirrorDir),
        readGitHeadSha(pmRoot),
        listMdFiles(path.join(mirrorDir, KANBAN_CARDS_DIR)),
        listTrackedBoardFiles(pmRoot)
      ])
      await writeMeta(mirrorDir, {
        pmRoot: path.resolve(pmRoot),
        updatedAt: new Date().toISOString(),
        headSha: headSha ?? prev?.headSha ?? null,
        localOnly: tracked.length === 0,
        hasBoard: true,
        hasWorkstreams: prev?.hasWorkstreams ?? false,
        cardCount: cardFiles.length
      })
    })
  } catch (err) {
    console.warn('[kanban:mirror] failed to mirror board.json', { pmRoot }, err)
  }
}

/** Incrementally mirror an intentional card create/update/rename from KanbanService. */
export async function mirrorWriteCard(
  pmRoot: string,
  filename: string,
  content: string,
  removedOldFilename?: string
): Promise<void> {
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return
  try {
    await serialByRoot(pmRoot, async () => {
      const mirrorCardsDir = path.join(mirrorDir, KANBAN_CARDS_DIR)
      await fs.mkdir(mirrorCardsDir, { recursive: true })
      await atomicWriteFile(path.join(mirrorCardsDir, filename), content)
      if (removedOldFilename && removedOldFilename !== filename) {
        await fs.rm(path.join(mirrorCardsDir, removedOldFilename), { force: true }).catch(() => {
          // Old mirror filename already absent.
        })
      }
      const [prev, headSha, cardFiles, tracked] = await Promise.all([
        readMeta(mirrorDir),
        readGitHeadSha(pmRoot),
        listMdFiles(mirrorCardsDir),
        listTrackedBoardFiles(pmRoot)
      ])
      await writeMeta(mirrorDir, {
        pmRoot: path.resolve(pmRoot),
        updatedAt: new Date().toISOString(),
        headSha: headSha ?? prev?.headSha ?? null,
        localOnly: tracked.length === 0,
        hasBoard: prev?.hasBoard ?? true,
        hasWorkstreams: prev?.hasWorkstreams ?? false,
        cardCount: cardFiles.length
      })
    })
  } catch (err) {
    console.warn('[kanban:mirror] failed to mirror card', { pmRoot, filename }, err)
  }
}

/** Remove a card from the mirror on intentional delete/archive from KanbanService. */
export async function mirrorRemoveCard(pmRoot: string, filename: string): Promise<void> {
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return
  try {
    await serialByRoot(pmRoot, async () => {
      const mirrorCardsDir = path.join(mirrorDir, KANBAN_CARDS_DIR)
      await fs.rm(path.join(mirrorCardsDir, filename), { force: true }).catch(() => {
        // Card not present in mirror.
      })
      const [prev, cardFiles] = await Promise.all([
        readMeta(mirrorDir),
        listMdFiles(mirrorCardsDir)
      ])
      if (prev) {
        await writeMeta(mirrorDir, {
          ...prev,
          updatedAt: new Date().toISOString(),
          cardCount: cardFiles.length
        })
      }
    })
  } catch (err) {
    console.warn('[kanban:mirror] failed to remove card from mirror', { pmRoot, filename }, err)
  }
}

/** Synchronously mirror an intentional `workstreams.json` write from WorkstreamService. */
export function mirrorWriteWorkstreamsSync(pmRoot: string, content: string): void {
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return
  try {
    atomicWriteSync(path.join(mirrorDir, WORKSTREAMS_FILE), content)
    const prev = readMetaSync(mirrorDir)
    const mirrorCardsDir = path.join(mirrorDir, KANBAN_CARDS_DIR)
    let cardCount = prev?.cardCount ?? 0
    try {
      cardCount = fsSync.readdirSync(mirrorCardsDir).filter((f) => f.endsWith('.md')).length
    } catch {
      // Mirror cards dir not created yet.
    }
    atomicWriteSync(
      path.join(mirrorDir, META_FILE),
      JSON.stringify(
        {
          pmRoot: path.resolve(pmRoot),
          updatedAt: new Date().toISOString(),
          headSha: prev?.headSha ?? null,
          localOnly: prev?.localOnly ?? true,
          hasBoard: prev?.hasBoard ?? false,
          hasWorkstreams: true,
          cardCount
        } satisfies BoardMirrorMeta,
        null,
        2
      ) + '\n'
    )
  } catch (err) {
    console.warn('[kanban:mirror] failed to mirror workstreams.json', { pmRoot }, err)
  }
}

/** Synchronously read mirrored `workstreams.json` content if present, else null. */
export function readMirroredWorkstreamsSync(pmRoot: string): string | null {
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return null
  try {
    return fsSync.readFileSync(path.join(mirrorDir, WORKSTREAMS_FILE), 'utf8')
  } catch {
    // No mirrored workstreams.json available.
    return null
  }
}

/**
 * Detect and auto-heal a git-induced wipe of a locally-excluded board.
 *
 * Restores from the `<userData>` mirror when:
 * - `.kleron/board.json` vanished while the mirror has `board.json`
 * - `.kleron/workstreams.json` vanished while the mirror has `workstreams.json`
 * - Mirrored cards vanished on disk alongside a git `HEAD` change, a missing
 *   `board.json`/`workstreams.json`, or a bulk wipe (≥ 3 cards) on a locally
 *   excluded board.
 *
 * Never interferes when the current git `HEAD` genuinely tracks board files
 * (so git-tracked board users keep normal branch behavior, and temporarily
 * checking out a pre-migration branch leaves the mirror intact until return).
 */
export async function detectAndHealGitWipe(pmRoot: string): Promise<BoardHealResult> {
  const noop: BoardHealResult = {
    healed: false,
    restoredBoard: false,
    restoredWorkstreams: false,
    restoredCards: 0
  }
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return noop

  return serialByRoot(pmRoot, async () => {
    const meta = await readMeta(mirrorDir)
    if (!meta) return noop

    const gitStatus = await probeKanbanGitStatus(pmRoot)
    // On a branch where board files are tracked in git, don't fight git's checkout.
    if (gitStatus.inGitRepo && gitStatus.trackedFiles.length > 0) {
      return noop
    }

    const kleronDir = path.join(pmRoot, KLERON_DIR)
    const diskBoardPath = path.join(kleronDir, KANBAN_BOARD_FILE)
    const diskWsPath = path.join(kleronDir, WORKSTREAMS_FILE)
    const diskCardsDir = path.join(kleronDir, KANBAN_CARDS_DIR)
    const mirrorBoardPath = path.join(mirrorDir, KANBAN_BOARD_FILE)
    const mirrorWsPath = path.join(mirrorDir, WORKSTREAMS_FILE)
    const mirrorCardsDir = path.join(mirrorDir, KANBAN_CARDS_DIR)

    const [
      diskHasBoard,
      diskHasWs,
      mirrorHasBoard,
      mirrorHasWs,
      diskCards,
      mirrorCards,
      currentHeadSha
    ] = await Promise.all([
      statOrNull(diskBoardPath).then((s) => s !== null),
      statOrNull(diskWsPath).then((s) => s !== null),
      statOrNull(mirrorBoardPath).then((s) => s !== null),
      statOrNull(mirrorWsPath).then((s) => s !== null),
      listMdFiles(diskCardsDir),
      listMdFiles(mirrorCardsDir),
      readGitHeadSha(pmRoot)
    ])

    const boardMissing = !diskHasBoard && mirrorHasBoard
    const workstreamsMissing = !diskHasWs && mirrorHasWs
    const diskCardSet = new Set(diskCards)
    const missingCards = mirrorCards.filter((f) => !diskCardSet.has(f))

    const headChanged = Boolean(meta.headSha && currentHeadSha && meta.headSha !== currentHeadSha)
    const shouldRestoreCards =
      missingCards.length > 0 &&
      (headChanged ||
        boardMissing ||
        workstreamsMissing ||
        (gitStatus.excludedBy !== null && missingCards.length >= 3))

    if (!boardMissing && !workstreamsMissing && !shouldRestoreCards) {
      return noop
    }

    await fs.mkdir(diskCardsDir, { recursive: true })

    let restoredBoard = false
    let restoredWorkstreams = false
    let restoredCards = 0

    if (boardMissing) {
      const content = await fs.readFile(mirrorBoardPath, 'utf8')
      await atomicWriteFile(diskBoardPath, content)
      restoredBoard = true
    }

    if (workstreamsMissing) {
      const content = await fs.readFile(mirrorWsPath, 'utf8')
      await atomicWriteFile(diskWsPath, content)
      restoredWorkstreams = true
    }

    if (shouldRestoreCards) {
      await Promise.all(
        missingCards.map(async (file) => {
          const content = await fs.readFile(path.join(mirrorCardsDir, file), 'utf8')
          await atomicWriteFile(path.join(diskCardsDir, file), content)
        })
      )
      restoredCards = missingCards.length
    }

    await writeMeta(mirrorDir, {
      ...meta,
      updatedAt: new Date().toISOString(),
      headSha: currentHeadSha ?? meta.headSha,
      cardCount: diskCards.length + restoredCards
    })

    console.warn('[kanban:recovery] restored local board files after external/git wipe', {
      pmRoot,
      restoredBoard,
      restoredWorkstreams,
      restoredCards,
      headChanged
    })

    return {
      healed: restoredBoard || restoredWorkstreams || restoredCards > 0,
      restoredBoard,
      restoredWorkstreams,
      restoredCards
    }
  })
}

interface InMemoryBoardSnapshot {
  boardJson: string | null
  workstreamsJson: string | null
  cards: Map<string, string>
}

async function captureInMemorySnapshot(pmRoot: string): Promise<InMemoryBoardSnapshot> {
  const kleronDir = path.join(pmRoot, KLERON_DIR)
  const boardJson = await fs.readFile(path.join(kleronDir, KANBAN_BOARD_FILE), 'utf8').catch(() => {
    // board.json absent
    return null
  })
  const workstreamsJson = await fs
    .readFile(path.join(kleronDir, WORKSTREAMS_FILE), 'utf8')
    .catch(() => {
      // workstreams.json absent
      return null
    })
  const cardsDir = path.join(kleronDir, KANBAN_CARDS_DIR)
  const files = await listMdFiles(cardsDir)
  const cards = new Map<string, string>()
  await Promise.all(
    files.map(async (file) => {
      const content = await fs.readFile(path.join(cardsDir, file), 'utf8').catch(() => null)
      if (content !== null) cards.set(file, content)
    })
  )
  return { boardJson, workstreamsJson, cards }
}

/**
 * Wrap a Kleron-driven git operation (`checkout`, `pull`, `merge`, `rebase`,
 * `discardAll`) so a locally-excluded board cannot be silently overwritten or
 * deleted when crossing a branch/commit boundary that tracked `.kleron/board*`.
 */
export async function withLocalBoardPreserved<T>(cwd: string, fn: () => Promise<T>): Promise<T> {
  let preOp: InMemoryBoardSnapshot | null = null
  try {
    const status = await probeKanbanGitStatus(cwd)
    if (status.inGitRepo && status.excludedBy !== null && status.trackedFiles.length === 0) {
      // Refresh durable mirror AND keep an in-memory copy for immediate post-op restore.
      await snapshotBoard(cwd).catch(() => {
        // Best-effort mirror refresh before git op; in-memory snapshot below still protects us.
      })
      const snap = await captureInMemorySnapshot(cwd)
      if (snap.boardJson !== null || snap.workstreamsJson !== null || snap.cards.size > 0) {
        preOp = snap
      }
    }
  } catch {
    // Probe failure must never block the git operation itself.
  }

  try {
    return await fn()
  } finally {
    try {
      const trackedAfter = await listTrackedBoardFiles(cwd)
      if (trackedAfter.length === 0) {
        if (preOp) {
          const kleronDir = path.join(cwd, KLERON_DIR)
          const cardsDir = path.join(kleronDir, KANBAN_CARDS_DIR)
          let restoredBoard = false
          let restoredWorkstreams = false
          let restoredCards = 0

          if (preOp.boardJson !== null) {
            const cur = await fs
              .readFile(path.join(kleronDir, KANBAN_BOARD_FILE), 'utf8')
              .catch(() => null)
            if (cur !== preOp.boardJson) {
              await atomicWriteFile(path.join(kleronDir, KANBAN_BOARD_FILE), preOp.boardJson)
              restoredBoard = true
            }
          }
          if (preOp.workstreamsJson !== null) {
            const cur = await fs
              .readFile(path.join(kleronDir, WORKSTREAMS_FILE), 'utf8')
              .catch(() => null)
            if (cur !== preOp.workstreamsJson) {
              await atomicWriteFile(path.join(kleronDir, WORKSTREAMS_FILE), preOp.workstreamsJson)
              restoredWorkstreams = true
            }
          }
          if (preOp.cards.size > 0) {
            await fs.mkdir(cardsDir, { recursive: true })
            for (const [file, content] of preOp.cards) {
              const cur = await fs.readFile(path.join(cardsDir, file), 'utf8').catch(() => null)
              if (cur !== content) {
                await atomicWriteFile(path.join(cardsDir, file), content)
                restoredCards++
              }
            }
          }

          if (restoredBoard || restoredWorkstreams || restoredCards > 0) {
            console.warn('[kanban:recovery] preserved local board across git operation', {
              cwd,
              restoredBoard,
              restoredWorkstreams,
              restoredCards
            })
          }
        } else {
          // Returning from an old branch (where board WAS tracked before `fn`) to a branch
          // where board is local/excluded: heal immediately from the durable `<userData>` mirror!
          await detectAndHealGitWipe(cwd)
        }
      }
    } catch (err) {
      console.warn('[kanban:recovery] post-git local board preservation check failed', { cwd }, err)
    }
  }
}
