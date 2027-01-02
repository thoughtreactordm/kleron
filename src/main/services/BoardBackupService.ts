// BoardBackupService: a local board mirror git can't touch.
// Checking out a branch that still tracks `.kleron/board` overwrites the ignored files, and
// switching back deletes them.
import { recordDiagnostic } from '../diagnostics/record'
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'

const mirrorDrops = createRepeatCollapser(60_000)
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
  restoredWorkstreams: boolean
}

let mirrorBaseDirResolver: () => string | null = () => null

export function setBoardMirrorBaseDirResolver(resolver: () => string | null): void {
  mirrorBaseDirResolver = resolver
}

function normalizeRootKey(pmRoot: string): string {
  const resolved = path.resolve(pmRoot)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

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

type BoardGitProbe = () => Promise<{
  status: Awaited<ReturnType<typeof probeKanbanGitStatus>>
  headSha: string | null
}>

/**
 * Reads the board's git state on first use and keeps it. Share one only between steps that run
 * back to back: each read starts four git processes, and a kept one misses later branch switches.
 */
export function createBoardGitProbe(pmRoot: string): BoardGitProbe {
  let read: ReturnType<BoardGitProbe> | null = null
  return () =>
    (read ??= Promise.all([probeKanbanGitStatus(pmRoot), readGitHeadSha(pmRoot)]).then(
      ([status, headSha]) => ({ status, headSha })
    ))
}

async function listMdFiles(dir: string): Promise<string[]> {
  try {
    return (await fs.readdir(dir)).filter((f) => f.endsWith('.md'))
  } catch {
    return []
  }
}

async function readMeta(mirrorDir: string): Promise<BoardMirrorMeta | null> {
  try {
    const raw = await fs.readFile(path.join(mirrorDir, META_FILE), 'utf8')
    return JSON.parse(raw) as BoardMirrorMeta
  } catch {
    return null
  }
}

function readMetaSync(mirrorDir: string): BoardMirrorMeta | null {
  try {
    const raw = fsSync.readFileSync(path.join(mirrorDir, META_FILE), 'utf8')
    return JSON.parse(raw) as BoardMirrorMeta
  } catch {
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

/** One log per running git operation, of the card files the app itself removed meanwhile. */
const appRemovalLogs = new Set<Set<string>>()

function cardFileKey(pmRoot: string, filename: string): string {
  return path.join(normalizeRootKey(pmRoot), filename)
}

function noteAppRemovedCard(pmRoot: string, filename: string): void {
  for (const log of appRemovalLogs) log.add(cardFileKey(pmRoot, filename))
}

/** Most cards match their mirror copy, and comparing is much cheaper than an atomic write. */
async function mirrorFile(from: string, to: string): Promise<void> {
  const [content, mirrored] = await Promise.all([
    fs.readFile(from, 'utf8'),
    fs.readFile(to, 'utf8').catch(() => null) // not mirrored yet
  ])
  if (content !== mirrored) await atomicWriteFile(to, content)
}

export async function snapshotBoard(
  pmRoot: string,
  opts?: { force?: boolean; probe?: BoardGitProbe }
): Promise<boolean> {
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir || !fsSync.existsSync(pmRoot)) return false

  return serialByRoot(pmRoot, async () => {
    if (!fsSync.existsSync(pmRoot)) return false
    const kleronDir = path.join(pmRoot, KLERON_DIR)
    const diskBoardPath = path.join(kleronDir, KANBAN_BOARD_FILE)
    const diskWsPath = path.join(kleronDir, WORKSTREAMS_FILE)
    const diskCardsDir = path.join(kleronDir, KANBAN_CARDS_DIR)

    const [hasBoard, hasWorkstreams, cardFiles, existingMeta] = await Promise.all([
      statOrNull(diskBoardPath).then((s) => s !== null),
      statOrNull(diskWsPath).then((s) => s !== null),
      listMdFiles(diskCardsDir),
      readMeta(mirrorDir)
    ])

    if (!hasBoard && !hasWorkstreams && cardFiles.length === 0) {
      return false
    }

    const { status: gitStatus, headSha } = await (opts?.probe ?? createBoardGitProbe(pmRoot))()
    const localOnly = !gitStatus.inGitRepo || gitStatus.trackedFiles.length === 0

    if (!opts?.force && existingMeta) {
      if (existingMeta.localOnly && !localOnly) {
        return false
      }

      // Anti-clobber: never overwrite a healthy mirror with missing board/workstreams or an abrupt
      // bulk drop of cards (classic git checkout wipe).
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

    if (hasBoard) await mirrorFile(diskBoardPath, path.join(mirrorDir, KANBAN_BOARD_FILE))
    if (hasWorkstreams) await mirrorFile(diskWsPath, path.join(mirrorDir, WORKSTREAMS_FILE))

    const diskSet = new Set(cardFiles)
    await Promise.all(
      cardFiles.map((file) =>
        mirrorFile(path.join(diskCardsDir, file), path.join(mirrorCardsDir, file))
      )
    )

    const existingMirrorCards = await listMdFiles(mirrorCardsDir)
    await Promise.all(
      existingMirrorCards
        .filter((f) => !diskSet.has(f))
        .map((f) =>
          fs.rm(path.join(mirrorCardsDir, f), { force: true }).catch(() => {
            // already removed by a concurrent write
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
    recordDiagnostic({
      level: 'warn',
      tag: 'kanban:mirror',
      msg: 'failed to mirror board.json',
      data: { pmRoot, error: serializeError(err) }
    })
  }
}

export async function mirrorWriteCard(
  pmRoot: string,
  filename: string,
  content: string,
  removedOldFilename?: string
): Promise<void> {
  if (removedOldFilename) noteAppRemovedCard(pmRoot, removedOldFilename)
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return
  try {
    await serialByRoot(pmRoot, async () => {
      const mirrorCardsDir = path.join(mirrorDir, KANBAN_CARDS_DIR)
      await fs.mkdir(mirrorCardsDir, { recursive: true })
      await atomicWriteFile(path.join(mirrorCardsDir, filename), content)
      if (removedOldFilename && removedOldFilename !== filename) {
        await fs.rm(path.join(mirrorCardsDir, removedOldFilename), { force: true }).catch(() => {
          // old mirror filename already absent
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
    recordDiagnostic({
      level: 'warn',
      tag: 'kanban:mirror',
      msg: 'failed to mirror card',
      data: { pmRoot, filename, error: serializeError(err) }
    })
  }
}

export async function mirrorRemoveCard(pmRoot: string, filename: string): Promise<void> {
  noteAppRemovedCard(pmRoot, filename)
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return
  try {
    await serialByRoot(pmRoot, async () => {
      const mirrorCardsDir = path.join(mirrorDir, KANBAN_CARDS_DIR)
      await fs.rm(path.join(mirrorCardsDir, filename), { force: true }).catch(() => {
        // card not present in the mirror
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
    recordDiagnostic({
      level: 'warn',
      tag: 'kanban:mirror',
      msg: 'failed to remove card from mirror',
      data: { pmRoot, filename, error: serializeError(err) }
    })
  }
}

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
    } catch (err) {
      const { report, repeats } = mirrorDrops(`meta\u0000${mirrorDir}`, Date.now())
      if (report) {
        recordDiagnostic({
          level: 'debug',
          tag: 'kanban:mirror',
          msg: 'could not count mirrored cards; keeping the previous count',
          data: { mirrorDir, ...(repeats ? { repeats } : {}), error: serializeError(err) }
        })
      }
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
    recordDiagnostic({
      level: 'warn',
      tag: 'kanban:mirror',
      msg: 'failed to mirror workstreams.json',
      data: { pmRoot, error: serializeError(err) }
    })
  }
}

export function readMirroredWorkstreamsSync(pmRoot: string): string | null {
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return null
  try {
    return fsSync.readFileSync(path.join(mirrorDir, WORKSTREAMS_FILE), 'utf8')
  } catch {
    return null
  }
}

/**
 * Heals only when a git `HEAD` change, a missing board or workstreams file, or a bulk wipe (3+
 * cards) points to git.
 * Never acts while `HEAD` tracks the board files: there, a branch switch is meant to change
 * them.
 */
export async function detectAndHealGitWipe(
  pmRoot: string,
  probe: BoardGitProbe = createBoardGitProbe(pmRoot)
): Promise<BoardHealResult> {
  const noop: BoardHealResult = {
    restoredWorkstreams: false
  }
  const mirrorDir = mirrorDirFor(pmRoot)
  if (!mirrorDir) return noop

  return serialByRoot(pmRoot, async () => {
    const meta = await readMeta(mirrorDir)
    if (!meta) return noop

    const { status: gitStatus, headSha: currentHeadSha } = await probe()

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

    const [diskHasBoard, diskHasWs, mirrorHasBoard, mirrorHasWs, diskCards, mirrorCards] =
      await Promise.all([
        statOrNull(diskBoardPath).then((s) => s !== null),
        statOrNull(diskWsPath).then((s) => s !== null),
        statOrNull(mirrorBoardPath).then((s) => s !== null),
        statOrNull(mirrorWsPath).then((s) => s !== null),
        listMdFiles(diskCardsDir),
        listMdFiles(mirrorCardsDir)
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

    recordDiagnostic({
      level: 'warn',
      tag: 'kanban:recovery',
      msg: 'restored local board files after external/git wipe',
      data: { pmRoot, restoredBoard, restoredWorkstreams, restoredCards, headChanged }
    })

    return {
      restoredWorkstreams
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
    return null
  })
  const workstreamsJson = await fs
    .readFile(path.join(kleronDir, WORKSTREAMS_FILE), 'utf8')
    .catch(() => {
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

export async function withLocalBoardPreserved<T>(cwd: string, fn: () => Promise<T>): Promise<T> {
  let preOp: InMemoryBoardSnapshot | null = null
  const removedByApp = new Set<string>()
  appRemovalLogs.add(removedByApp)
  try {
    const status = await probeKanbanGitStatus(cwd)
    if (status.inGitRepo && status.excludedBy !== null && status.trackedFiles.length === 0) {
      await snapshotBoard(cwd).catch((err) => {
        const { report, repeats } = mirrorDrops(`snapshot\u0000${cwd}`, Date.now())
        if (report) {
          recordDiagnostic({
            level: 'debug',
            tag: 'kanban:recovery',
            msg: 'pre-operation board snapshot failed; continuing without it',
            data: { cwd, ...(repeats ? { repeats } : {}), error: serializeError(err) }
          })
        }
        // Best-effort mirror refresh before git op; in-memory snapshot below still protects us.
      })
      const snap = await captureInMemorySnapshot(cwd)
      if (snap.boardJson !== null || snap.workstreamsJson !== null || snap.cards.size > 0) {
        preOp = snap
      }
    }
  } catch (err) {
    const { report, repeats } = mirrorDrops(`preserve-probe\u0000${cwd}`, Date.now())
    if (report) {
      recordDiagnostic({
        level: 'debug',
        tag: 'kanban:recovery',
        msg: 'probing the board before a git operation failed; continuing',
        data: {
          cwd,
          ...(repeats
            ? { repeats }
            : {
                // Probe failure must never block the git operation itself.
              }),
          error: serializeError(err)
        }
      })
    }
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

          // Git deletes these files but never leaves other content in them, so a file that differs
          // was edited in the app meanwhile.
          if (preOp.boardJson !== null) {
            const cur = await fs
              .readFile(path.join(kleronDir, KANBAN_BOARD_FILE), 'utf8')
              .catch(() => null)
            if (cur === null) {
              await atomicWriteFile(path.join(kleronDir, KANBAN_BOARD_FILE), preOp.boardJson)
              restoredBoard = true
            }
          }
          if (preOp.workstreamsJson !== null) {
            const cur = await fs
              .readFile(path.join(kleronDir, WORKSTREAMS_FILE), 'utf8')
              .catch(() => null)
            if (cur === null) {
              await atomicWriteFile(path.join(kleronDir, WORKSTREAMS_FILE), preOp.workstreamsJson)
              restoredWorkstreams = true
            }
          }
          if (preOp.cards.size > 0) {
            await fs.mkdir(cardsDir, { recursive: true })
            for (const [file, content] of preOp.cards) {
              if (removedByApp.has(cardFileKey(cwd, file))) continue
              const cur = await fs.readFile(path.join(cardsDir, file), 'utf8').catch(() => null)
              if (cur === null) {
                await atomicWriteFile(path.join(cardsDir, file), content)
                restoredCards++
              }
            }
          }

          if (restoredBoard || restoredWorkstreams || restoredCards > 0) {
            recordDiagnostic({
              level: 'warn',
              tag: 'kanban:recovery',
              msg: 'preserved local board across git operation',
              data: { cwd, restoredBoard, restoredWorkstreams, restoredCards }
            })
          }
        } else {
          await detectAndHealGitWipe(cwd)
        }
      }
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'kanban:recovery',
        msg: 'post-git local board preservation check failed',
        data: { cwd, error: serializeError(err) }
      })
    } finally {
      appRemovalLogs.delete(removedByApp)
    }
  }
}
