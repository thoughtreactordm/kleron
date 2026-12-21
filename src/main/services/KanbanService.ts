// KanbanService: reads and writes the `.kleron/` board as frontmatter-markdown cards.
// Paths resolve against the PM root, never an agent's cwd, so worktree agents don't write boards
// into their worktrees.
import fs from 'fs/promises'
import path from 'path'
import { parse as parseFrontmatter, stringify as stringifyFrontmatter } from '../util/frontmatter'
import { ulid } from 'ulid'
import { getPmRoot } from './projectState'
import { workstreamService, type WorkstreamAllocator } from './WorkstreamService'
import { archiveFile } from './archiveFile'
import { atomicWriteFile as atomicWrite, statOrNull } from './fileOps'
import { createKeyedSerial } from '../util/serialByKey'
import { applyBoardGitExclude } from '../util/workspaceFiles'
import {
  detectAndHealGitWipe,
  mirrorRemoveCard,
  mirrorWriteBoard,
  mirrorWriteCard,
  snapshotBoard
} from './BoardBackupService'
import { readChecks } from './checks/checksFile'
import {
  AGENT_TODO_STATUS,
  DEFAULT_KANBAN_COLUMNS,
  KANBAN_BOARD_FILE,
  KANBAN_BOARD_VERSION,
  TRIAGE_STATUS,
  KANBAN_CARDS_DIR,
  KLERON_DIR,
  type KanbanBoard,
  type KanbanBoardSnapshot,
  type KanbanBoardStorage,
  type KanbanCard,
  type KanbanCardCreate,
  type KanbanCardUpdate,
  type KanbanColumn,
  type KanbanInitOptions,
  type KanbanPriority,
  type KanbanTriageKind,
  KANBAN_AGENT_EFFORTS
} from '../../shared/kanban'
import type { ReasoningEffort } from '../../shared/modelCapabilities'
import { createRepeatCollapser, serializeError } from '../../shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'

const KNOWN_FRONTMATTER_KEYS = new Set([
  'taskId',
  'title',
  'status',
  'priority',
  'labels',
  'triageKind',
  'workstream',
  'workstreamId',
  'workstreamDependsOn',
  'dependsOn',
  'agent',
  'effort',
  'blocked',
  'blockedReason',
  'wave',
  'repo',
  'branch',
  'prUrl',
  'ticketKey',
  'order',
  'created',
  'updated'
])

const RETIRED_COLUMNS = new Set(['blocked', 'agent-planning', 'verify'])

const VALID_PRIORITIES: ReadonlySet<KanbanPriority> = new Set([
  'none',
  'low',
  'medium',
  'high',
  'urgent'
])

const VALID_TRIAGE_KINDS: ReadonlySet<KanbanTriageKind> = new Set([
  'bug',
  'suggestion',
  'human-verify'
])

const VALID_EFFORTS: ReadonlySet<ReasoningEffort> = new Set(KANBAN_AGENT_EFFORTS)

const serialByRoot = createKeyedSerial()

const BOARD_RECOVERY_REPEAT_MS = 10 * 60_000
const boardRecoveryRepeats = createRepeatCollapser(BOARD_RECOVERY_REPEAT_MS)
const RECOVERY_FILES_LISTED = 20

export interface BoardRecoverySummary {
  root: string

  persist: boolean
  cardCount: number

  unparseable: string[]

  cardsDirError: string | null
  workstreamsError: string | null
}

export function recordBoardRecovery(s: BoardRecoverySummary, now: number = Date.now()): void {
  const lost = s.unparseable.length > 0 || !!s.workstreamsError
  const dirFailed = !!s.cardsDirError && s.cardsDirError !== 'ENOENT'
  const level = lost || s.persist || dirFailed ? 'warn' : s.cardsDirError ? 'info' : 'debug'
  const key = [s.root, s.persist, s.cardsDirError, s.workstreamsError, ...s.unparseable].join(
    '\u0000'
  )
  const { report, repeats } = boardRecoveryRepeats(key, now)
  if (!report) return
  const msg = s.unparseable.length
    ? 'recovered board skipped unparseable card files'
    : s.workstreamsError
      ? 'board recovered but workstream recovery failed'
      : s.persist
        ? 'recreated missing board.json from existing cards on disk'
        : s.cardsDirError
          ? 'board.json and cards dir missing; using default columns'
          : 'synthesized board from card files (board.json missing)'
  recordDiagnostic({
    level,
    tag: 'kanban:recovery',
    msg,
    data: {
      pmRoot: s.root,
      persist: s.persist,
      cardCount: s.cardCount,
      unparseableCount: s.unparseable.length,
      ...(s.unparseable.length ? { files: s.unparseable.slice(0, RECOVERY_FILES_LISTED) } : {}),
      ...(s.cardsDirError ? { cardsDirError: s.cardsDirError } : {}),
      ...(s.workstreamsError ? { workstreamsError: s.workstreamsError } : {}),
      ...(repeats ? { repeats } : {})
    }
  })
}

function normalizeText(value?: string): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function normalizeEffort(effort?: string): ReasoningEffort | undefined {
  return typeof effort === 'string' && VALID_EFFORTS.has(effort as ReasoningEffort)
    ? (effort as ReasoningEffort)
    : undefined
}

export class KanbanService {
  constructor(
    private readonly resolveRoot: () => string | null = getPmRoot,

    private readonly workstreams: WorkstreamAllocator = workstreamService
  ) {}

  private root(): string {
    const root = this.resolveRoot()
    if (!root) throw new Error('No project is open in Kleron.')
    return root
  }

  kleronDir(): string {
    return path.join(this.root(), KLERON_DIR)
  }

  private boardFilePath(): string {
    return path.join(this.kleronDir(), KANBAN_BOARD_FILE)
  }

  private cardsDir(): string {
    return path.join(this.kleronDir(), KANBAN_CARDS_DIR)
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    return serialByRoot(this.root(), task)
  }

  async isInitialized(): Promise<boolean> {
    let file: string
    try {
      file = this.boardFilePath()
    } catch {
      return false
    }
    if ((await statOrNull(file)) !== null) return true
    return this.hasOrphanCardFiles()
  }

  private async hasOrphanCardFiles(): Promise<boolean> {
    try {
      const entries = await fs.readdir(this.cardsDir())
      return entries.some((f) => f.endsWith('.md'))
    } catch {
      return false
    }
  }

  /**
   * A pure read unless `persist` is set, so background readers (`ProjectModelService`, watchers)
   * never write.
   */
  private async synthesizeBoardFromCards(opts?: { persist?: boolean }): Promise<KanbanBoard> {
    const columns: KanbanColumn[] = DEFAULT_KANBAN_COLUMNS.map((c) => ({ ...c }))
    const knownIds = new Set(columns.map((c) => c.id))
    let files: string[] = []
    let cardsDirError: string | null = null
    try {
      files = (await fs.readdir(this.cardsDir())).filter((f) => f.endsWith('.md'))
    } catch (err) {
      cardsDirError = (err as NodeJS.ErrnoException)?.code ?? 'unknown'
    }
    const unparseable: string[] = []
    for (const file of files) {
      try {
        const card = await this.parseCardFile(path.join(this.cardsDir(), file))
        if (
          card.status &&
          card.status !== TRIAGE_STATUS &&
          !RETIRED_COLUMNS.has(card.status) &&
          !knownIds.has(card.status)
        ) {
          knownIds.add(card.status)
          columns.push({ id: card.status, title: card.status, order: columns.length })
        }
      } catch {
        unparseable.push(file)
        // Ignore unparseable card files while recovering board.json.
      }
    }
    const board: KanbanBoard = { version: KANBAN_BOARD_VERSION, columns }
    let workstreamsError: string | null = null
    if (opts?.persist) {
      await this.writeBoard(board)
      try {
        workstreamService.forRoot(this.root()).recoverFromBoardCardsIfMissing()
      } catch (err) {
        workstreamsError = err instanceof Error ? err.message : String(err)
      }
    }
    recordBoardRecovery({
      root: this.root(),
      persist: !!opts?.persist,
      cardCount: files.length,
      unparseable,
      cardsDirError,
      workstreamsError
    })
    return board
  }

  async init(options?: KanbanInitOptions): Promise<KanbanBoard> {
    return this.serial(() => this.initNow(options))
  }

  private async initNow(options?: KanbanInitOptions): Promise<KanbanBoard> {
    if ((await statOrNull(this.boardFilePath())) !== null) return this.readBoard()
    if (await this.hasOrphanCardFiles()) return this.synthesizeBoardFromCards({ persist: true })
    const storage = options?.storage ?? defaultBoardStorageResolver()
    await applyBoardGitExclude(this.root(), storage)
    await fs.mkdir(this.cardsDir(), { recursive: true })
    const board: KanbanBoard = {
      version: KANBAN_BOARD_VERSION,
      columns: DEFAULT_KANBAN_COLUMNS.map((c) => ({ ...c }))
    }
    await this.writeBoard(board)
    return board
  }

  private async ensureInitialized(): Promise<void> {
    if ((await statOrNull(this.boardFilePath())) === null) await this.initNow()
  }

  async readBoard(): Promise<KanbanBoard> {
    let raw: string
    try {
      raw = await fs.readFile(this.boardFilePath(), 'utf8')
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') {
        await detectAndHealGitWipe(this.root()).catch(() => {
          // Best-effort mirror heal before falling back to card scan.
        })
        const healed = await fs.readFile(this.boardFilePath(), 'utf8').catch(() => null)
        if (healed !== null) {
          raw = healed
        } else if (await this.hasOrphanCardFiles()) {
          return this.synthesizeBoardFromCards()
        } else {
          throw err
        }
      } else {
        throw err
      }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error('.kleron/board.json is not valid JSON')
    }
    const obj = (parsed ?? {}) as Partial<KanbanBoard>
    const columns = Array.isArray(obj.columns) ? obj.columns : []
    const normalized: KanbanColumn[] = columns
      .filter((c): c is KanbanColumn => !!c && typeof c.id === 'string')
      .map((c, i) => ({
        id: c.id,
        title: typeof c.title === 'string' ? c.title : c.id,
        order: typeof c.order === 'number' ? c.order : i,
        ...(typeof c.wipLimit === 'number' ? { wipLimit: c.wipLimit } : {})
      }))
      .sort((a, b) => a.order - b.order)
    const board: KanbanBoard = {
      version: typeof obj.version === 'number' ? obj.version : KANBAN_BOARD_VERSION,
      columns: normalized.length > 0 ? normalized : DEFAULT_KANBAN_COLUMNS.map((c) => ({ ...c }))
    }
    const next = board.version < KANBAN_BOARD_VERSION ? this.migrateBoard(board) : board

    if (next !== board) {
      await this.writeBoard(next)
      if (board.version < 5) await this.migrateRetiredColumnCards()
    }
    return next
  }

  private async migrateRetiredColumnCards(): Promise<void> {
    const dir = this.cardsDir()
    let files: string[]
    try {
      files = (await fs.readdir(dir)).filter((f) => f.endsWith('.md'))
    } catch {
      return
    }
    for (const file of files) {
      const filePath = path.join(dir, file)
      let card: KanbanCard
      try {
        card = await this.parseCardFile(filePath)
      } catch {
        continue
      }
      if (!RETIRED_COLUMNS.has(card.status)) continue
      if (card.status === 'blocked') {
        card.status = 'todo'
        card.blocked = true
      } else if (card.status === 'agent-planning') {
        card.status = 'backlog'
      } else if (card.status === 'verify') {
        card.status = 'in-review'
      }
      card.updated = new Date().toISOString()
      const serialized = serializeCard(card)
      await atomicWrite(filePath, serialized)
      await mirrorWriteCard(this.root(), file, serialized)
    }
  }

  private async writeBoard(board: KanbanBoard): Promise<void> {
    const json = JSON.stringify(board, null, 2) + '\n'
    await atomicWrite(this.boardFilePath(), json)
    await mirrorWriteBoard(this.root(), json)
  }

  async getBoard(): Promise<KanbanBoardSnapshot | null> {
    let root: string
    try {
      root = this.root()
    } catch {
      return null
    }
    await detectAndHealGitWipe(root).catch(() => {
      // Best-effort auto-heal; proceed with live read.
    })
    if (!(await this.isInitialized())) return null
    const board = await this.readBoard()
    const cards = await this.listCards(undefined, board)

    void snapshotBoard(root).catch(() => {
      // Best-effort background mirror seed.
    })
    return {
      board,
      cards,
      checks: readChecks(root)
    }
  }

  async listCards(
    filter?: { status?: string; workstream?: string },

    board?: KanbanBoard
  ): Promise<KanbanCard[]> {
    if (!board && !(await this.isInitialized())) return []
    const dir = this.cardsDir()
    let files: string[]
    try {
      files = (await fs.readdir(dir)).filter((f) => f.endsWith('.md'))
    } catch {
      return []
    }
    const parsed = await Promise.all(
      files.map((file) =>
        this.parseCardFile(path.join(dir, file)).catch(() => {
          // Skip unparseable files rather than failing the whole listing.
          return null
        })
      )
    )
    const cards = parsed.filter((card): card is KanbanCard => card !== null)
    const columns = (board ?? (await this.readBoard())).columns
    const columnOrder = new Map(columns.map((c, i) => [c.id, c.order ?? i]))
    const byStatus = filter?.status ? cards.filter((c) => c.status === filter.status) : cards
    const ws = filter?.workstream
    const scoped = ws
      ? byStatus.filter((c) => c.workstream === ws || c.workstreamId === ws)
      : byStatus
    return scoped.sort((a, b) => {
      const ca = columnOrder.get(a.status) ?? Number.MAX_SAFE_INTEGER
      const cb = columnOrder.get(b.status) ?? Number.MAX_SAFE_INTEGER
      if (ca !== cb) return ca - cb
      if (a.order !== b.order) return a.order - b.order
      return a.created.localeCompare(b.created)
    })
  }

  async getCard(taskId: string): Promise<KanbanCard | null> {
    const file = await this.findCardFile(taskId)
    if (!file) return null
    try {
      return await this.parseCardFile(file)
    } catch {
      return null
    }
  }

  async createCard(input: KanbanCardCreate): Promise<KanbanCard> {
    const title = input.title?.trim()
    if (!title) throw new Error('A card title is required.')
    return this.serial(() => this.createCardNow(input, title))
  }

  private async createCardNow(input: KanbanCardCreate, title: string): Promise<KanbanCard> {
    await this.ensureInitialized()

    const board = await this.readBoard()
    const status = input.status ?? board.columns[0]?.id ?? 'backlog'
    this.assertColumn(board, status)

    const priority = this.normalizePriority(input.priority)
    const now = new Date().toISOString()
    const order = input.order ?? (await this.nextOrderInColumn(status, board))
    const workstream = input.workstream?.trim() || undefined
    const card: KanbanCard = {
      taskId: ulid(),
      title,
      status,
      triageKind: this.normalizeTriageKind(input.triageKind),
      priority,
      labels: Array.isArray(input.labels) ? input.labels.filter((l) => typeof l === 'string') : [],
      workstream,

      workstreamId: workstream ? this.workstreams.allocateCardId(workstream) : undefined,
      workstreamDependsOn: normalizeWorkstreamTags(input.workstreamDependsOn),
      dependsOn: normalizeWorkstreamTags(input.dependsOn),
      agent: normalizeText(input.agent),
      effort: normalizeEffort(input.effort),
      blocked: input.blocked ? true : undefined,
      blockedReason: input.blocked ? normalizeText(input.blockedReason) : undefined,
      wave: normalizeText(input.wave),
      repo: normalizeText(input.repo),
      branch: normalizeText(input.branch),
      prUrl: normalizeText(input.prUrl),
      ticketKey: normalizeText(input.ticketKey),
      created: now,
      updated: now,
      order,
      body: input.body ?? '',
      extra: {}
    }
    const cardPath = this.cardFilePath(card)
    const serialized = serializeCard(card)
    await atomicWrite(cardPath, serialized)
    await mirrorWriteCard(this.root(), path.basename(cardPath), serialized)
    return card
  }

  async updateCard(taskId: string, patch: KanbanCardUpdate): Promise<KanbanCard> {
    return this.serial(() => this.updateCardNow(taskId, patch))
  }

  private async updateCardNow(taskId: string, patch: KanbanCardUpdate): Promise<KanbanCard> {
    const existingPath = await this.findCardFile(taskId)
    if (!existingPath) throw new Error(`No card found with taskId "${taskId}".`)
    const card = await this.parseCardFile(existingPath)
    const beforeSignature = cardContentSignature(card)

    if (patch.title !== undefined) {
      const title = patch.title.trim()
      if (!title) throw new Error('A card title cannot be empty.')
      card.title = title
    }
    if (patch.status !== undefined) {
      this.assertColumn(await this.readBoard(), patch.status)
      card.status = patch.status
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'triageKind')) {
      card.triageKind = this.normalizeTriageKind(patch.triageKind)
    }
    if (patch.priority !== undefined) card.priority = this.normalizePriority(patch.priority)
    if (patch.labels !== undefined) {
      card.labels = patch.labels.filter((l) => typeof l === 'string')
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'workstream')) {
      const next = patch.workstream?.trim() || undefined
      if (next !== card.workstream) {
        // Reassign: retire the old id and mint a fresh one from the TARGET stream's counter (the source
        // is never decremented — no reuse).
        card.workstream = next
        card.workstreamId = next ? this.workstreams.allocateCardId(next) : undefined
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'workstreamDependsOn')) {
      card.workstreamDependsOn = normalizeWorkstreamTags(patch.workstreamDependsOn)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'dependsOn')) {
      card.dependsOn = normalizeWorkstreamTags(patch.dependsOn)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'agent')) {
      card.agent = normalizeText(patch.agent)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'effort')) {
      card.effort = normalizeEffort(patch.effort)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'blocked')) {
      card.blocked = patch.blocked ? true : undefined
      if (!card.blocked) card.blockedReason = undefined
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'blockedReason')) {
      const reason = normalizeText(patch.blockedReason)
      card.blockedReason = reason
      if (reason && !Object.prototype.hasOwnProperty.call(patch, 'blocked')) {
        card.blocked = true
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'wave')) {
      card.wave = normalizeText(patch.wave)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'repo')) {
      card.repo = normalizeText(patch.repo)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'branch')) {
      card.branch = normalizeText(patch.branch)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'prUrl')) {
      card.prUrl = normalizeText(patch.prUrl)
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'ticketKey')) {
      card.ticketKey = normalizeText(patch.ticketKey)
    }
    if (patch.body !== undefined) card.body = patch.body
    if (patch.order !== undefined) card.order = patch.order

    const nextPath = this.cardFilePath(card)
    const renamed = path.resolve(nextPath) !== path.resolve(existingPath)

    // If nothing material changed, keep `updated` and skip the write, so tracked card files don't
    // show phantom diffs in git.
    if (!renamed && cardContentSignature(card) === beforeSignature) {
      return card
    }
    card.updated = new Date().toISOString()

    // New file first, then drop the old one: a crash between leaves a duplicate, never a loss.
    const serialized = serializeCard(card)
    await atomicWrite(nextPath, serialized)
    if (renamed) {
      try {
        await fs.rm(existingPath, { force: true })
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'kanban:update',
          msg: 'could not remove the renamed card file',
          data: { taskId, file: existingPath, error: serializeError(err) }
        })
      }
    }
    await mirrorWriteCard(
      this.root(),
      path.basename(nextPath),
      serialized,
      renamed ? path.basename(existingPath) : undefined
    )
    return card
  }

  async moveCard(taskId: string, status: string, order?: number): Promise<KanbanCard> {
    return this.serial(async () => {
      const board = await this.readBoard()
      this.assertColumn(board, status)
      const resolvedOrder = order ?? (await this.nextOrderInColumn(status, board))
      return this.updateCardNow(taskId, { status, order: resolvedOrder })
    })
  }

  async deleteCard(taskId: string, opts?: { archive?: boolean }): Promise<boolean> {
    return this.serial(() => this.deleteCardNow(taskId, opts))
  }

  private async deleteCardNow(taskId: string, opts?: { archive?: boolean }): Promise<boolean> {
    const file = await this.findCardFile(taskId)
    if (!file) return false
    try {
      if (opts?.archive) await archiveFile(file)
      else await fs.unlink(file)
      await mirrorRemoveCard(this.root(), path.basename(file))
      return true
    } catch (err) {
      recordDiagnostic({
        level: 'error',
        tag: 'kanban:delete',
        msg: 'could not delete card file',
        data: { taskId, file, error: serializeError(err) }
      })
      return false
    }
  }

  private assertColumn(board: KanbanBoard, status: string): void {
    if (status === TRIAGE_STATUS) return
    if (!board.columns.some((c) => c.id === status)) {
      const ids = board.columns.map((c) => c.id).join(', ')
      throw new Error(`Unknown column "${status}". Valid columns: ${ids}.`)
    }
  }

  private normalizePriority(priority?: KanbanPriority): KanbanPriority {
    if (!priority) return 'none'
    return VALID_PRIORITIES.has(priority) ? priority : 'none'
  }

  private normalizeTriageKind(triageKind?: KanbanTriageKind): KanbanTriageKind | undefined {
    if (!triageKind) return undefined
    return VALID_TRIAGE_KINDS.has(triageKind) ? triageKind : undefined
  }

  private async nextOrderInColumn(status: string, board: KanbanBoard): Promise<number> {
    const orders = (await this.listCards({ status }, board)).map((c) => c.order)
    return orders.length === 0 ? 0 : Math.max(...orders) + 1
  }

  private cardFilePath(card: KanbanCard): string {
    return path.join(this.cardsDir(), `${card.taskId}-${slugify(card.title)}.md`)
  }

  async getCardPath(taskId: string): Promise<string | null> {
    return this.findCardFile(taskId)
  }

  private async findCardFile(taskId: string): Promise<string | null> {
    const dir = this.cardsDir()
    let files: string[]
    try {
      files = await fs.readdir(dir)
    } catch {
      // cards directory doesn't exist yet: no card file to find
      return null
    }
    const match = files.find((f) => f.startsWith(`${taskId}-`) && f.endsWith('.md'))
    return match ? path.join(dir, match) : null
  }

  private async parseCardFile(filePath: string): Promise<KanbanCard> {
    const raw = await fs.readFile(filePath, 'utf8')
    const { data, content } = parseFrontmatter(raw)
    const fm = data as Record<string, unknown>

    const extra: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(fm)) {
      if (!KNOWN_FRONTMATTER_KEYS.has(key)) extra[key] = value
    }

    const fileBaseId = path.basename(filePath).split('-')[0]

    const stat = await statOrNull(filePath)
    const fallbackTime = stat?.mtime.toISOString() ?? new Date().toISOString()

    return {
      taskId: typeof fm.taskId === 'string' ? fm.taskId : fileBaseId,
      title: typeof fm.title === 'string' ? fm.title : 'Untitled',
      status: typeof fm.status === 'string' ? fm.status : 'backlog',
      triageKind: this.normalizeTriageKind(fm.triageKind as KanbanTriageKind | undefined),
      priority: this.normalizePriority(fm.priority as KanbanPriority | undefined),
      labels: Array.isArray(fm.labels) ? fm.labels.filter((l) => typeof l === 'string') : [],
      workstream: typeof fm.workstream === 'string' && fm.workstream ? fm.workstream : undefined,
      workstreamId:
        typeof fm.workstreamId === 'string' && fm.workstreamId ? fm.workstreamId : undefined,
      workstreamDependsOn: normalizeWorkstreamTags(
        Array.isArray(fm.workstreamDependsOn) ? (fm.workstreamDependsOn as string[]) : undefined
      ),
      dependsOn: normalizeWorkstreamTags(
        Array.isArray(fm.dependsOn) ? (fm.dependsOn as string[]) : undefined
      ),
      agent: normalizeText(typeof fm.agent === 'string' ? fm.agent : undefined),
      effort: normalizeEffort(typeof fm.effort === 'string' ? fm.effort : undefined),
      blocked: fm.blocked === true ? true : undefined,
      blockedReason:
        fm.blocked === true
          ? normalizeText(typeof fm.blockedReason === 'string' ? fm.blockedReason : undefined)
          : undefined,
      wave: normalizeText(typeof fm.wave === 'string' ? fm.wave : undefined),
      repo: normalizeText(typeof fm.repo === 'string' ? fm.repo : undefined),
      branch: normalizeText(typeof fm.branch === 'string' ? fm.branch : undefined),
      prUrl: normalizeText(typeof fm.prUrl === 'string' ? fm.prUrl : undefined),
      ticketKey: normalizeText(typeof fm.ticketKey === 'string' ? fm.ticketKey : undefined),
      created: typeof fm.created === 'string' ? fm.created : fallbackTime,
      updated: typeof fm.updated === 'string' ? fm.updated : fallbackTime,
      order: typeof fm.order === 'number' ? fm.order : 0,
      body: content.replace(/^\n+/, '').replace(/\s+$/, ''),
      extra
    }
  }

  private migrateBoard(board: KanbanBoard): KanbanBoard {
    let columns = board.columns.map((column) => ({ ...column }))
    if (board.version < 3) {
      insertColumnIfMissing(columns, { id: 'in-review', title: 'In Review', order: 0 }, 'done')

      insertColumnIfMissing(
        columns,
        { id: AGENT_TODO_STATUS, title: 'Agent To Do', order: 0 },
        'in-progress'
      )
    }

    columns = columns.filter((column) => !RETIRED_COLUMNS.has(column.id))

    return {
      version: KANBAN_BOARD_VERSION,
      columns: columns.map((column, index) => ({
        ...column,
        order: index
      }))
    }
  }
}

function serializeCard(card: KanbanCard): string {
  const frontmatter: Record<string, unknown> = {
    taskId: card.taskId,
    title: card.title,
    status: card.status,
    ...(card.priority !== 'none' ? { priority: card.priority } : {}),
    labels: card.labels,
    ...(card.triageKind ? { triageKind: card.triageKind } : {}),
    ...(card.workstream ? { workstream: card.workstream } : {}),
    ...(card.workstreamId ? { workstreamId: card.workstreamId } : {}),
    ...(card.workstreamDependsOn && card.workstreamDependsOn.length > 0
      ? { workstreamDependsOn: card.workstreamDependsOn }
      : {}),
    ...(card.dependsOn && card.dependsOn.length > 0 ? { dependsOn: card.dependsOn } : {}),
    ...(card.agent ? { agent: card.agent } : {}),
    ...(card.effort ? { effort: card.effort } : {}),
    ...(card.blocked ? { blocked: true } : {}),
    ...(card.blocked && card.blockedReason ? { blockedReason: card.blockedReason } : {}),
    ...(card.wave ? { wave: card.wave } : {}),
    ...(card.repo ? { repo: card.repo } : {}),
    ...(card.branch ? { branch: card.branch } : {}),
    ...(card.prUrl ? { prUrl: card.prUrl } : {}),
    ...(card.ticketKey ? { ticketKey: card.ticketKey } : {}),
    order: card.order,
    created: card.created,
    updated: card.updated
  }
  for (const [key, value] of Object.entries(card.extra)) {
    if (!KNOWN_FRONTMATTER_KEYS.has(key)) frontmatter[key] = value
  }
  const body = card.body.trim()
  return stringifyFrontmatter(body ? `${body}\n` : '', frontmatter)
}

function cardContentSignature(card: KanbanCard): string {
  return serializeCard({ ...card, updated: '' })
}

function normalizeWorkstreamTags(tags?: string[]): string[] | undefined {
  if (!Array.isArray(tags)) return undefined
  const cleaned = [
    ...new Set(
      tags
        .filter((t) => typeof t === 'string')
        .map((t) => t.trim())
        .filter(Boolean)
    )
  ]
  return cleaned.length > 0 ? cleaned : undefined
}

function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '')
  return slug || 'card'
}

function insertColumnIfMissing(
  columns: KanbanColumn[],
  column: KanbanColumn,
  anchorId: string
): void {
  if (columns.some((existing) => existing.id === column.id)) return

  const anchorIndex = columns.findIndex((existing) => existing.id === anchorId)
  if (anchorIndex >= 0) {
    columns.splice(anchorIndex, 0, column)
    return
  }

  const doneIndex = columns.findIndex((existing) => existing.id === 'done')
  if (doneIndex >= 0) {
    columns.splice(doneIndex, 0, column)
    return
  }

  columns.push(column)
}

export const kanbanService = new KanbanService()

/**
 * The singleton when `root` is unset, else a fresh instance bound to `root`, workstream
 * allocation included. Never re-point the singleton.
 */
export function kanbanServiceFor(root: string | undefined): KanbanService {
  return root ? new KanbanService(() => root, workstreamService.forRoot(root)) : kanbanService
}

type DefaultBoardStorageResolver = () => KanbanBoardStorage

let defaultBoardStorageResolver: DefaultBoardStorageResolver = () => 'exclude'

export function registerDefaultBoardStorageResolver(fn: DefaultBoardStorageResolver): void {
  defaultBoardStorageResolver = fn
}

type ReviewCheckoutRelease = (projectPath: string, taskId: string) => void

let reviewCheckoutRelease: ReviewCheckoutRelease | null = null

/**
 * Registered at wiring time in `src/main/index.ts` with `releaseChatAssignmentOnReview`.
 * Injected rather than imported because TaskWorktreeService imports this module.
 */
export function registerReviewCheckoutRelease(fn: ReviewCheckoutRelease): void {
  reviewCheckoutRelease = fn
}

export function releaseCheckoutOnReview(
  card: KanbanCard,
  projectPath: string | null | undefined
): KanbanCard {
  if (card.status === 'in-review' && projectPath) reviewCheckoutRelease?.(projectPath, card.taskId)
  return card
}
