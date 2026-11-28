// familiar/FamiliarHost.ts — owns Familiar's lifetime (spec-familiar D2, §5.1,
// §8). Everything it needs arrives as constructor arguments, and it never
// imports the renderer or electron, so P5 can build it in a process with no
// window. `familiarHostMain.ts` supplies the electron-bound pieces and flips it
// with `familiar.enabled`.

import type { ExecutorRegistry } from '../services/executors/ExecutorRegistry'
import type { ProviderUsageService } from '../services/usage/ProviderUsageService'
import type { SecretsService } from '../services/SecretsService'
import type { SettingsSchema } from '../../shared/settings/types'
import { ulid } from 'ulid'
import {
  FAMILIAR_IPC,
  briefRequestId,
  type Approval,
  type ApprovalVia,
  type FamiliarAvatar,
  type FamiliarBrief,
  type FamiliarCard,
  type FamiliarChannel,
  type FamiliarFeedCard,
  type FamiliarNotice,
  type FamiliarSchedule,
  type FamiliarStatus,
  type FamiliarTopic,
  type InboxItem,
  type CatalogRefreshSummary,
  type Directive,
  type DirectiveInput,
  type LinkPreview,
  type ProjectAccess,
  type ProjectAccessInput,
  type RequestOrigin,
  type Run,
  type RunScope,
  type UpkeepTemplateInfo
} from '../../shared/familiar/types'
import { parseFamiliarAvatar } from '../../shared/familiar/avatar'
import { localDay } from '../../shared/familiar/wallClock'
import { createAttachmentHooks, readMediaDataUri } from './attachments'
import { createLinkPreviews } from './linkPreviews'
import { FamiliarAuditLog } from './audit'
import {
  BRIEF_SOURCE_ID,
  BriefContributors,
  briefScheduleSource,
  produceBrief,
  type BriefSummarizer
} from './brief'
import type { KanbanPriority } from '../../shared/kanban'
import { syncCards } from './cards'
import { chainBriefContributor } from './chainBrief'
import { ConnectorHub, type ConnectorHubDeps } from './connectors/hub'
import { createInboundHandler } from './connectors/inbound'
import type { RequestNote } from './connectors/types'
import { eventsTopic, type EventsTopic } from './eventsTopic'
import { HostSummaries } from './hostSummary'
import type { CatalogSnapshot } from './catalogRefresh/diff'
import {
  CATALOG_SOURCE_ID,
  catalogBriefContributor,
  catalogScheduleSource,
  refreshCatalogs,
  renderCatalogReport,
  usedChanges,
  type CatalogRefreshRecord,
  type ModelUsage
} from './catalogRefresh/refresh'
import {
  approveDirective,
  approveAccess,
  deleteDirective,
  pauseAccesses,
  resumeAccesses,
  reviseScope,
  saveDirective,
  saveProjectAccess,
  setDefaultDirective
} from './access'
import { RunEngine, type RunEngineDeps } from './RunEngine'
import { Scheduler } from './scheduler'
import type { FamiliarStore } from './store'
import { clearFamiliarToolBridge, setFamiliarToolBridge } from './toolBridge'
import type { TriageBoard } from './upkeep/findings'
import { builtinUpkeepTemplates } from './upkeep/registry'
import type { UpkeepTemplate } from './upkeep/types'
import { Upkeep } from './upkeep/upkeep'
import { ScheduledRequests } from './scheduledRequests'
import { boardSourceKind } from './events/board'
import { ciSourceKind, type CiDeps } from './events/ci'
import { ghInboundSourceKind, type GhInboundDeps } from './events/ghInbound'
import { releaseSourceKind, type ReleaseDeps } from './events/release'
import { EventSources, type EventSourceKind } from './events/eventSources'

/** How often queued runs are re-checked (a new day, a quota window reset). */
const PUMP_INTERVAL_MS = 60_000
/** Chains the feed scans for cards, newest first; older ones keep the card they have. */
const CHAIN_CARD_SCAN = 30

/** An open store and how to close it. */
export interface FamiliarStoreHandle {
  store: FamiliarStore
  close(): void
}

/** The `familiar.*` settings the host reads. */
export type FamiliarSettings = Pick<
  SettingsSchema,
  | 'familiar.enabled'
  | 'familiar.keepAwake'
  | 'familiar.catalogRefresh.enabled'
  | 'familiar.linkPreviews.enabled'
  | 'familiar.events.dailyCap'
> &
  RetiredFamiliarSettings

/**
 * The host's own settings, which left the schema with it (WS37-15, spec-familiar-squad
 * §10.1). The host no longer starts; `familiarHostMain.ts` fills these with their
 * last defaults until the code goes at parity (P3).
 */
export interface RetiredFamiliarSettings {
  'familiar.name': string
  'familiar.role': string
  'familiar.maxConcurrentRuns': number
  'familiar.defaultDailyCapUsd': number
  'familiar.runTimeoutMinutes': number
  'familiar.approvalExpiryHours': number
  'familiar.maxApprovalResumes': number
  'familiar.chain.checkTimeoutMinutes': number
  'familiar.chain.retries': number
  'familiar.chain.maxCoordinatorTurns': number
  'familiar.brief.enabled': boolean
  'familiar.brief.time': string
  'familiar.brief.weekdays': string[]
  'familiar.summary.hostFallback': boolean
  'familiar.summary.quietMinutes': number
  'familiar.filing.timeoutMs': number
}

/** The OS power seam (D10, §14.3), electron-bound in `familiarHostMain.ts`. */
export interface FamiliarPower {
  /** `powerMonitor.isOnBatteryPower()`. */
  onBattery(): boolean
  /** `platform/keepAwake.holdAwake`. */
  holdAwake(reason: string): () => void
  /** `powerMonitor` `resume` and `unlock-screen`; returns the unsubscribe. */
  onWake(listener: () => void): () => void
}

export interface FamiliarHostDeps {
  executors: ExecutorRegistry
  usage: ProviderUsageService
  secrets: SecretsService
  /** Git against the access's project (`worktree.ts`). */
  git: RunEngineDeps['git']
  /** The card↔worktree binding (TaskWorktreeService). */
  bindings: RunEngineDeps['bindings']
  readCard: RunEngineDeps['readCard']
  readBoard: RunEngineDeps['readBoard']
  readWorkstream: RunEngineDeps['readWorkstream']
  isClaimedByOther: RunEngineDeps['isClaimedByOther']
  /** The main-process broadcast tap a run's events are read from. */
  onBroadcast: RunEngineDeps['onBroadcast']
  /** Fan-out to every window (and any main-process tap). */
  broadcast: (channel: string, ...args: unknown[]) => void
  /** Open (and migrate) the store. Called once, by the constructor. */
  openStore: () => FamiliarStoreHandle
  auditFile: string
  /** The personal access's folder, where its supervisor turns run. */
  personalRoot?: string
  /** Where a run with no project in scope starts (`RunEngineDeps.activeRepos`, OQ3). */
  activeRepos?: RunEngineDeps['activeRepos']
  /**
   * `userData/familiar/media`: local copies of card images (SK9). Without it
   * cards carry no images and a long answer stays clipped.
   */
  mediaDir?: string
  /** Where runs' scratch folders go (`RunEngineDeps.scratchRoot`). */
  scratchRoot?: string
  /** `gh auth status` for the preflight (`github.ts`). */
  ghAuthStatus?: RunEngineDeps['ghAuthStatus']
  /** The routing profile's pick for a routed run (WS31-27). */
  route?: RunEngineDeps['route']
  /** Jev, which files a request no rule did (§4.4, `DecisionService.decide`). */
  decide?: RunEngineDeps['decide']
  /** A chain's host checks (`chainChecks.runChecks`, WS31-41). */
  runChecks?: RunEngineDeps['runChecks']
  /** The PR a chain's phase branch heads (`github.findPullRequest`, WS31-45). */
  findPullRequest?: RunEngineDeps['findPullRequest']
  /** GitHub Actions reads for the `ci` event source (`github.ts`); without them it isn't offered. */
  ci?: Pick<CiDeps, 'listRuns' | 'failedLog'>
  /** Issue and PR reads for the `gh-inbound` event source (`github.ts`); without them it isn't offered. */
  ghInbound?: Pick<GhInboundDeps, 'listItems' | 'viewer'>
  /** Tag, release and commit reads for the `release` event source; without them it isn't offered. */
  release?: Pick<ReleaseDeps, 'listTags' | 'listReleases' | 'readTagLog'>
  /** Watches a project's `.kleron/` for the `board` event source; without it that source isn't offered. */
  watchBoard?: (projectRoot: string, changed: () => void) => () => void
  /** Toast, OS notification or tray badge, by window state (D21). */
  alert?: (notice: FamiliarNotice) => void
  settings: () => FamiliarSettings
  /** Local day for the inbox's brief, `YYYY-MM-DD`. */
  today?: () => string
  /** Keep-awake and wake events; without it the scheduler still runs, on the pump alone. */
  power?: FamiliarPower
  /**
   * The brief's summary line (§5.10) and the host fallback summaries (S6);
   * without it the brief and the feed's cards stay deterministic.
   */
  summarize?: BriefSummarizer
  /** Where upkeep files triage cards; without it a finding is recorded but files no card. */
  board?: TriageBoard
  /** Upkeep templates; defaults to the built-ins. */
  upkeepTemplates?: UpkeepTemplate[]
  /** Kleron's model catalogs and where models are used (WS31-22); without it no refresh is scheduled. */
  catalog?: {
    read(): Promise<CatalogSnapshot>
    usage(scopes: RunScope[]): ModelUsage[]
  }
  /** The chat app (spec-familiar-connectors C4); without it Familiar has no connector. */
  connector?: Omit<ConnectorHubDeps, 'store' | 'inbound'>
}

/** Topics whose change can change a feed card, so they also invalidate `cards`. */
/** A scheduled slot as a request's origin (P1). */
export function scheduleOrigin(sourceId: string, slot: Date, catchUp: boolean): RequestOrigin {
  return { schedule: { sourceId, slotAt: slot.getTime(), ...(catchUp && { catchUp }) } }
}

const CARD_SOURCES: ReadonlySet<FamiliarTopic> = new Set(['runs', 'inbox', 'briefs', 'chains'])

/** Topics that can move a row of the Schedules list, so they also invalidate `schedules`. */
const SCHEDULE_SOURCES: ReadonlySet<FamiliarTopic> = new Set(['status', 'accesses'])

const NO_BOARD: TriageBoard = {
  create: () => {
    throw new Error('No board is wired up')
  },
  isOpen: () => false,
  update: () => {}
}

/**
 * Why the host is going down. `disabled` and `pause-quit` (the quit prompt's
 * "Pause and quit", §5.9) park running runs; `quit` leaves them for startup
 * recovery (§8).
 */
export type FamiliarDisposeReason = 'disabled' | 'pause-quit' | 'quit'

const PARK_REASON: Partial<Record<FamiliarDisposeReason, string>> = {
  disabled: 'Familiar was turned off',
  'pause-quit': 'Paused when Kleron quit'
}

export class FamiliarHost {
  readonly store: FamiliarStore
  readonly audit: FamiliarAuditLog
  readonly engine: RunEngine
  /** The brief, upkeep and catalog refresh register their schedules here (§5.4). */
  readonly scheduler: Scheduler
  /** Upkeep findings, catalog changes and chains add their brief sections here. */
  readonly briefContributors = new BriefContributors()
  /** Upkeep jobs: one schedule source each, findings to triage cards (WS31-20). */
  readonly upkeep: Upkeep
  /** Recurring and deferred requests: one schedule source each (spec-familiar-p3 §4.2). */
  readonly requests: ScheduledRequests
  /** Event sources each project access switched on, polled on the pump (spec-familiar-p3 §4.4). */
  readonly eventSources: EventSources
  /** Cards and approval whys a cheap model writes when a run's agent stays quiet (S6). */
  readonly summaries: HostSummaries
  /** The chat app's adapter and pairing (spec-familiar-connectors C3); null without `deps.connector`. */
  readonly connectors: ConnectorHub | null
  private readonly handle: FamiliarStoreHandle
  /** Each appended run event, coalesced per run into the `events` topic. */
  private readonly events: EventsTopic
  /** Topics changed in this tick, sent once at its end; null when none wait. */
  private pendingTopics: Set<FamiliarTopic> | null = null
  private disposed = false
  private pumpTimer: ReturnType<typeof setInterval> | null = null
  private offWake: (() => void) | null = null
  private offBrief: (() => void) | null = null
  private offUpkeepBrief: (() => void) | null = null
  private offChainBrief: (() => void) | null = null
  private offCatalog: (() => void)[] = []
  /** The refresh in flight, so a second request joins it. */
  private refreshing: Promise<CatalogRefreshRecord> | null = null
  /** The brief being written, so a second request joins it. */
  private briefing: Promise<FamiliarBrief> | null = null
  /** Link titles and thumbnails, fetched once per URL while the setting is on (SK9). */
  private readonly linkPreviews: ReturnType<typeof createLinkPreviews> | null

  constructor(readonly deps: FamiliarHostDeps) {
    this.handle = deps.openStore()
    this.linkPreviews = deps.mediaDir
      ? createLinkPreviews({
          mediaDir: deps.mediaDir,
          enabled: () => deps.settings()['familiar.linkPreviews.enabled']
        })
      : null
    this.store = this.handle.store
    this.events = eventsTopic((runId, seq) =>
      deps.broadcast(FAMILIAR_IPC.changed, { topic: 'events', runId, seq })
    )
    this.store.onRunEvent = (runId, seq) => this.events.push(runId, seq)
    this.audit = new FamiliarAuditLog(deps.auditFile)
    this.connectors = deps.connector
      ? new ConnectorHub({
          store: this.store,
          name: () => deps.settings()['familiar.name'],
          changed: () => this.notify('connector'),
          ...deps.connector,
          // Buttons, Tells, thread replies and commands, as the window makes them (C9, C10).
          inbound: createInboundHandler({
            store: this.store,
            engine: () => this.engine,
            pauseAccesses: () => this.pauseAccesses(),
            resumeAccesses: () => this.resumeAccesses(),
            settings: deps.connector.settings,
            name: () => deps.settings()['familiar.name'],
            post: (msg) => this.connectors?.post(msg) ?? Promise.resolve(null)
          })
        })
      : null
    this.engine = new RunEngine({
      store: this.store,
      executors: deps.executors,
      git: deps.git,
      bindings: deps.bindings,
      readCard: deps.readCard,
      readBoard: deps.readBoard,
      readWorkstream: deps.readWorkstream,
      isClaimedByOther: deps.isClaimedByOther,
      usage: deps.usage,
      // Decoded, not just stored: a key that won't decrypt can't bill a run.
      anthropicKeySet: () => deps.secrets.get('anthropic.apiKey').length > 0,
      onBroadcast: deps.onBroadcast,
      settings: deps.settings,
      identity: () => {
        const s = deps.settings()
        return { name: s['familiar.name'], role: s['familiar.role'] }
      },
      notify: (topic) => this.notify(topic),
      audit: this.audit,
      ...(deps.alert && { alert: (notice: FamiliarNotice) => this.alert(notice) }),
      ...(deps.ghAuthStatus && { ghAuthStatus: deps.ghAuthStatus }),
      ...(deps.route && { route: deps.route }),
      ...(deps.decide && { decide: deps.decide }),
      ...(deps.runChecks && { runChecks: deps.runChecks }),
      ...(deps.findPullRequest && { findPullRequest: deps.findPullRequest }),
      ...(deps.board && {
        moveCard: (root: string, taskId: string, status: string) =>
          deps.board!.update(root, taskId, { status }),
        updateCardBody: (root: string, taskId: string, body: string) =>
          deps.board!.update(root, taskId, { body }),
        updateCardPriority: (root: string, taskId: string, priority: KanbanPriority) =>
          deps.board!.update(root, taskId, { priority })
      }),
      ...(deps.today && { today: deps.today }),
      ...(deps.personalRoot && { personalRoot: deps.personalRoot }),
      ...(deps.scratchRoot && { scratchRoot: deps.scratchRoot }),
      ...(deps.activeRepos && { activeRepos: deps.activeRepos }),
      ...(deps.mediaDir && { attachments: createAttachmentHooks(deps.mediaDir) }),
      ...(this.connectors && {
        // Decisions and notes made in Kleron show in the chat app too (C12).
        approvalDecided: (approval: Approval, via?: ApprovalVia) =>
          void this.connectors?.approvalDecided(approval, via),
        requestNote: (requestId: string, note: RequestNote) =>
          void this.connectors
            ?.noteRequest(requestId, note)
            .catch((err) => console.warn('[familiar] connector note failed:', err))
      }),
      accessesChanged: () => this.syncAccesses(),
      schedulesChanged: () => {
        this.requests.sync()
        this.notify('schedules')
      },
      upkeep: {
        prompt: (input) => this.upkeep.prompt(input),
        report: (run, work, findings) => this.upkeep.report(run, work, findings),
        complete: (run, work, keys) => this.upkeep.complete(run, work, keys),
        routeHints: (templateId) => this.upkeep.routeHints(templateId)
      }
    })
    const power = deps.power
    this.scheduler = new Scheduler({
      store: this.store,
      onChange: (topic) => this.notify(topic),
      ...(power && {
        keepAwake: {
          enabled: () => deps.settings()['familiar.keepAwake'],
          onBattery: () => power.onBattery(),
          activeRuns: () => this.engine.activeRuns,
          hold: (reason) => power.holdAwake(reason)
        }
      })
    })
    this.upkeep = new Upkeep({
      store: this.store,
      scheduler: this.scheduler,
      templates: deps.upkeepTemplates ?? builtinUpkeepTemplates({ bindings: deps.bindings }),
      engine: this.engine,
      board: deps.board ?? NO_BOARD,
      notify: (topic) => this.notify(topic),
      mintId: ulid
    })
    this.requests = new ScheduledRequests({
      store: this.store,
      scheduler: this.scheduler,
      engine: this.engine
    })
    const kinds: EventSourceKind[] = []
    if (deps.ci) kinds.push(ciSourceKind({ store: this.store, ...deps.ci }))
    if (deps.ghInbound) kinds.push(ghInboundSourceKind(deps.ghInbound))
    if (deps.release) kinds.push(releaseSourceKind(deps.release))
    if (deps.watchBoard) {
      kinds.push(
        boardSourceKind({
          store: this.store,
          readBoard: deps.readBoard,
          held: (root, accessId) => this.heldCards(root, accessId),
          watch: deps.watchBoard
        })
      )
    }
    this.eventSources = new EventSources({
      store: this.store,
      engine: this.engine,
      kinds,
      settings: () => ({ dailyCap: deps.settings()['familiar.events.dailyCap'] }),
      ...(deps.ghAuthStatus && { ghAuthStatus: deps.ghAuthStatus }),
      alert: (notice) => {
        if (!this.disposed) this.alert(notice)
      },
      name: () => this.displayName()
    })
    this.summaries = new HostSummaries({
      store: this.store,
      ...(deps.summarize && { summarize: deps.summarize }),
      settings: () => {
        const s = deps.settings()
        return {
          enabled: s['familiar.summary.hostFallback'],
          quietMinutes: s['familiar.summary.quietMinutes'],
          capUsd: s['familiar.defaultDailyCapUsd']
        }
      },
      goalTitle: (run) => this.goalTitle(run),
      notify: (topic) => this.notify(topic),
      ...(deps.today && { today: deps.today })
    })
  }

  /** Cards a chat or a Familiar run holds: bound to a conversation, or a live run's goal. */
  private heldCards(root: string, accessId: string): Set<string> {
    const held = new Set(this.deps.bindings.list(root).map((b) => b.taskId))
    for (const r of this.store.listRuns({ accessId, states: ['queued', 'running'] })) {
      if (r.goalRef) held.add(r.goalRef)
    }
    return held
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  start(): void {
    this.syncIdentity()
    setFamiliarToolBridge(this.engine)
    // Recovery first, so a run cut off by the last quit is never picked up as queued work.
    this.engine
      .recover()
      .then(() => this.tick())
      .catch((err) => console.error('[familiar] startup recovery failed:', err))
    this.offBrief = this.scheduler.register(
      briefScheduleSource({
        settings: () => {
          const s = this.deps.settings()
          return {
            enabled: s['familiar.brief.enabled'],
            time: s['familiar.brief.time'],
            weekdays: s['familiar.brief.weekdays']
          }
        },
        fire: (catchUp, slot) => {
          this.generateBrief('schedule', scheduleOrigin(BRIEF_SOURCE_ID, slot, catchUp)).catch(
            (err) => console.error('[familiar] the scheduled brief failed:', err)
          )
        }
      })
    )
    this.upkeep.sync()
    this.requests.sync()
    this.offUpkeepBrief = this.briefContributors.register(this.upkeep.briefContributor())
    this.offChainBrief = this.briefContributors.register(
      chainBriefContributor({
        store: this.store,
        readCard: this.deps.readCard,
        plan: (ownershipId) => this.engine.planChain({ ownershipId })
      })
    )
    const catalog = this.deps.catalog
    if (catalog) {
      this.offCatalog = [
        this.scheduler.register(
          catalogScheduleSource({
            enabled: () => this.deps.settings()['familiar.catalogRefresh.enabled'],
            fire: (catchUp, slot) => {
              this.refreshCatalog()
                .then((record) =>
                  this.openCatalogRequest(record, scheduleOrigin(CATALOG_SOURCE_ID, slot, catchUp))
                )
                .catch((err) => console.error('[familiar] the model catalog refresh failed:', err))
            }
          })
        ),
        this.briefContributors.register(
          catalogBriefContributor({
            store: this.store,
            usage: () => catalog.usage(this.store.listScopes())
          })
        )
      ]
    }
    this.pumpTimer = setInterval(() => void this.tick(), PUMP_INTERVAL_MS)
    this.pumpTimer.unref?.()
    // Timers stop while the machine sleeps, so waking re-checks the schedule at once.
    this.offWake =
      this.deps.power?.onWake(() => {
        this.scheduler
          .wake()
          .then(() => this.engine.advanceChains())
          .then(() => this.engine.pump())
          .catch((err) => console.error('[familiar] wake re-check failed:', err))
      }) ?? null
    void this.connectors?.sync()
    this.notify('status')
  }

  /**
   * The minute tick: expire stale approvals and proposals, fire due schedules (which may
   * queue runs), re-check owned workstreams' chains (which may queue a step),
   * then re-check queued runs. Fallback summaries for quiet runs go on beside it.
   */
  private async tick(): Promise<void> {
    try {
      this.engine.expireApprovals()
      this.engine.expireProposals()
    } catch (err) {
      console.error('[familiar] approval expiry failed:', err)
    }
    this.summaries.check().catch((err) => console.error('[familiar] host summaries failed:', err))
    // Polls run beside the tick: a slow gh call never holds up the queue.
    this.eventSources.tick().catch((err) => console.error('[familiar] event sources failed:', err))
    await this.scheduler.tick()
    await this.engine.advanceChains()
    return this.engine.pump()
  }

  /**
   * Follow a settings change: the name and role, the keep-awake switch, the
   * brief's slot, and the chat app's switch and provider.
   */
  syncSettings(): void {
    this.syncIdentity()
    this.scheduler.syncKeepAwake()
    void this.scheduler.tick()
    void this.connectors?.sync()
  }

  /** Mirror the settings' name and role into the store. */
  syncIdentity(): void {
    const s = this.deps.settings()
    const current = this.store.getIdentity()
    if (current?.name === s['familiar.name'] && current?.role === s['familiar.role']) return
    this.store.saveIdentity(s['familiar.name'], s['familiar.role'])
  }

  /** The saved look; null is the default. */
  avatar(): FamiliarAvatar | null {
    return this.store.getIdentity()?.avatar ?? null
  }

  /** Save the look (null resets it). An unknown animal, fur, eye or tone is refused. */
  saveAvatar(avatar: FamiliarAvatar | null): FamiliarAvatar | null {
    const parsed = avatar === null ? null : parseFamiliarAvatar(avatar)
    if (avatar !== null && !parsed) throw new Error('That avatar has an unknown animal or colour.')
    this.store.saveAvatar(parsed)
    this.notify('status')
    return parsed
  }

  /**
   * Hand a notice on (D21). An away notice (`push` set) goes to push and to
   * the chat app as `connector`, each only when the project access's
   * `channels` keep it (spec-familiar-p3 §4.5, spec-familiar-connectors C11).
   * One that goes anywhere carries what waits on you, for its count line.
   */
  private alert(notice: FamiliarNotice): void {
    if (!this.deps.alert) return
    const { push: event, connector: _connector, ...rest } = notice
    void _connector
    if (!event) return this.deps.alert(rest)
    const access = notice.accessId ? this.store.getAccess(notice.accessId) : null
    const keeps = (channel: FamiliarChannel): boolean =>
      !access || access.channels.includes(channel)
    const away = {
      ...(keeps('push') && { push: event }),
      ...(keeps('connector') && { connector: event })
    }
    if (!away.push && !away.connector) return this.deps.alert(rest)
    this.deps.alert({
      ...rest,
      ...away,
      waiting: {
        approvals: this.store.listApprovals({ status: 'pending' }).length,
        parked: this.store.countRuns('parked')
      }
    })
  }

  status(): FamiliarStatus {
    const s = this.deps.settings()
    return {
      enabled: s['familiar.enabled'],
      running: !this.disposed,
      name: s['familiar.name'],
      role: s['familiar.role'],
      avatar: this.avatar(),
      activeRuns: this.store.countRuns('running'),
      pendingApprovals: this.store.listApprovals({ status: 'pending' }).length,
      nextScheduled: this.scheduler.nextScheduled(),
      nextByAccess: this.scheduler.nextByAccess(),
      error: null
    }
  }

  inbox(): InboxItem[] {
    return this.store.listInbox((this.deps.today ?? localDay)()).flatMap((item) => {
      if (item.kind === 'chain') return [this.engine.describeChainItem(item)]
      if (item.kind === 'episode') return this.engine.describeLandingItem(item) ?? []
      return [item]
    })
  }

  // ── The Summary feed (spec-familiar-summary S4, S5, S7) ────────────────────

  /**
   * The feed's cards, brought up to date with today's inbox, live runs and
   * recent chains first, so the inbox and the feed never disagree.
   */
  cards(limit?: number): FamiliarFeedCard[] {
    const roots = new Map(this.store.listAccesses().map((a) => [a.id, a.projectRoot]))
    return syncCards(
      {
        store: this.store,
        inbox: this.inbox(),
        goalTitle: (run) => this.goalTitle(run, roots.get(run.accessId)),
        chains: this.store.listChains({ limit: CHAIN_CARD_SCAN }),
        describeChain: (chain) => this.engine.describeChainCard(chain)
      },
      limit
    )
  }

  /** A run's goal card's title, or null without one. */
  private goalTitle(
    run: Run,
    root = this.store.getAccess(run.accessId)?.projectRoot
  ): string | null {
    if (run.recovery?.goal) return run.recovery.goal.title
    return root && run.goalRef ? (this.deps.readCard(root, run.goalRef)?.title ?? null) : null
  }

  /** Mark a card read: the feed's digest unpins. */
  markCardRead(cardId: string): FamiliarCard | null {
    const card = this.store.markCardRead(cardId)
    this.notify('cards')
    return card
  }

  /** A card image as a data URI (SK9); only Familiar's own media folder is read. */
  readMedia(file: string): string {
    if (!this.deps.mediaDir) throw new Error('Familiar keeps no card images here.')
    return readMediaDataUri(this.deps.mediaDir, file)
  }

  /** A link's title and thumbnail for its card (SK9); null while previews are off. */
  linkPreview(url: string): Promise<LinkPreview | null> {
    return this.linkPreviews?.preview(url) ?? Promise.resolve(null)
  }

  // ── The brief (D4, D17, §5.10) ─────────────────────────────────────────────

  /**
   * Write today's brief and store it, replacing an earlier one for the day,
   * then open the day's brief request (P2) or add the rewrite to it. A
   * scheduled brief raises the "brief ready" `report` notice; Generate now
   * doesn't, since you're already looking. A request while one is being
   * written joins it. `origin` is the scheduled slot it was written for.
   */
  generateBrief(trigger: 'schedule' | 'manual', origin?: RequestOrigin): Promise<FamiliarBrief> {
    this.briefing ??= this.writeBrief(trigger, origin).finally(() => {
      this.briefing = null
    })
    return this.briefing
  }

  private async writeBrief(
    trigger: 'schedule' | 'manual',
    origin: RequestOrigin = {}
  ): Promise<FamiliarBrief> {
    const brief = await produceBrief(
      {
        store: this.store,
        contributors: () => this.briefContributors.list(),
        readCard: this.deps.readCard,
        ...(this.deps.summarize && { summarize: this.deps.summarize }),
        defaultCapUsd: () => this.deps.settings()['familiar.defaultDailyCapUsd'],
        metered: (brand) => this.deps.usage.brands().includes(brand),
        displayName: () => this.displayName(),
        ...(this.deps.today && { today: this.deps.today })
      },
      trigger
    )
    if (this.disposed) throw new Error('Familiar stopped before the brief was written.')
    this.store.saveBrief(brief)
    this.openBriefRequest(brief, trigger, origin)
    this.notify('briefs')
    this.notify('inbox')
    if (trigger === 'schedule') {
      this.alert({
        kind: 'report',
        toast: true,
        push: 'brief',
        title: `${this.displayName()}: brief ready`,
        body: `The brief for ${brief.day} is in the Brief tab.`,
        itemId: `brief:${brief.day}`
      })
    }
    return brief
  }

  /**
   * Re-read Kleron's model catalogs, diff and store them (WS31-22). A notice
   * names models in use that were retired or repriced. A request while one
   * runs joins it.
   */
  refreshCatalog(): Promise<CatalogRefreshRecord> {
    const catalog = this.deps.catalog
    if (!catalog) return Promise.reject(new Error('Catalog refresh is not available.'))
    this.refreshing ??= refreshCatalogs({
      store: this.store,
      read: () => catalog.read(),
      usage: () => catalog.usage(this.store.listScopes()),
      alert: (notice) => {
        if (!this.disposed) this.alert(notice)
      }
    }).finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  /**
   * The brief's request (P2): its first update is the narrative, the feed pins
   * it until read, and a reply asks about it in the same thread. With no
   * access to file it under, the brief stays a plain digest card.
   */
  private openBriefRequest(
    brief: FamiliarBrief,
    trigger: 'schedule' | 'manual',
    origin: RequestOrigin
  ): void {
    const narrative = brief.narrative.trim()
    try {
      this.engine.openRequest({
        id: briefRequestId(brief.day),
        source: trigger === 'schedule' ? 'schedule' : 'ui',
        text: `Write the brief for ${brief.day}.`,
        origin,
        digest: { day: brief.day },
        update: { headline: `Brief for ${brief.day}`, ...(narrative && { body: narrative }) }
      })
    } catch (err) {
      console.warn('[familiar] the brief opened no request:', err)
    }
  }

  /**
   * A scheduled catalog refresh that found something opens a request with the
   * diff (P2), under where an unscoped Tell goes. One that found nothing opens none.
   */
  private openCatalogRequest(record: CatalogRefreshRecord, origin: RequestOrigin): void {
    const { changes, newGaps, errors } = record.report
    const catalog = this.deps.catalog
    if (this.disposed || !catalog || (!changes.length && !newGaps.length)) return
    const usage = catalog.usage(this.store.listScopes())
    const inUse = usedChanges(changes, usage).length
    const count = changes.length + newGaps.length
    try {
      this.engine.openRequest({
        source: 'schedule',
        text: "Refresh Kleron's model catalogs and report what changed.",
        origin,
        update: {
          headline:
            `Model catalog: ${count} ${count === 1 ? 'change' : 'changes'}` +
            (inUse ? `, ${inUse} in use` : ''),
          body: renderCatalogReport(changes, newGaps, errors, usage),
          ...(inUse > 0 && { next: 'Update the routing profiles or cards that use them.' })
        }
      })
    } catch (err) {
      console.warn('[familiar] the catalog refresh opened no request:', err)
    }
  }

  /** The palette's Refresh model catalog now, summarised for its toast. */
  async refreshCatalogNow(): Promise<CatalogRefreshSummary> {
    const record = await this.refreshCatalog()
    const catalog = this.deps.catalog!
    return {
      changes: record.report.changes.length + record.report.newGaps.length,
      inUse: usedChanges(record.report.changes, catalog.usage(this.store.listScopes())).length,
      failed: record.report.errors.map((e) => e.source)
    }
  }

  private displayName(): string {
    return this.deps.settings()['familiar.name'].trim() || 'Familiar'
  }

  /** The inbox's Run now on a catch-up offer. */
  async runCatchUp(sourceId: string): Promise<void> {
    await this.scheduler.runCatchUp(sourceId)
    void this.engine.pump()
  }

  /** The inbox's Skip on a catch-up offer. */
  skipCatchUp(sourceId: string): void {
    this.scheduler.skipCatchUp(sourceId)
  }

  // ── The Schedules list (spec-familiar-p3 P5, §4.3) ────────────────────────

  /** Every schedule source, soonest first, with the newest request each one opened. */
  schedules(): FamiliarSchedule[] {
    const latest = this.store.latestScheduledRequests()
    return this.scheduler.list((sourceId) => latest.get(sourceId) ?? null)
  }

  pauseSchedule(sourceId: string): void {
    this.scheduler.pause(sourceId)
  }

  resumeSchedule(sourceId: string): void {
    this.scheduler.resume(sourceId)
  }

  /** Fire a source now, outside its cadence, and start what it queued. */
  async runScheduleNow(sourceId: string): Promise<void> {
    await this.scheduler.runNow(sourceId)
    void this.engine.pump()
  }

  /**
   * Remove a recurring request from its directive's schedule (a tighten, so no
   * approval), or cancel a deferred request. The brief, catalog refresh and
   * upkeep checks are switched off where they're set up instead.
   */
  deleteSchedule(sourceId: string): void {
    const row = this.schedules().find((s) => s.sourceId === sourceId)
    if (!row) throw new Error('That schedule is gone. Reopen the Schedules list.')
    const { owner } = row
    if (row.kind === 'deferred' && owner.kind === 'directive' && owner.requestId) {
      this.engine.cancelScheduled(owner.requestId)
      return
    }
    if (row.kind !== 'request' || owner.kind !== 'directive' || !owner.jobId) {
      throw new Error(
        row.kind === 'upkeep'
          ? "Upkeep checks are switched off in the directive's Upkeep step."
          : `Switch the ${row.label.toLowerCase()} off in Settings → Familiar.`
      )
    }
    const work = this.store.getScope(owner.accessId, owner.directiveId)
    const schedule = work?.directive.schedule
    if (!work || !schedule) throw new Error("That recurring request's directive is gone.")
    const jobs = schedule.jobs.filter((j) => j.id !== owner.jobId)
    this.accessesChanged(
      reviseScope(
        this.store,
        owner.accessId,
        { schedule: { ...schedule, jobs } },
        Date.now(),
        owner.directiveId
      )
    )
  }

  /** The Schedules list's Edit on a deferred request: a new start time. */
  moveSchedule(requestId: string, at: number): void {
    this.engine.moveScheduled(requestId, at)
  }

  // ── Project access and directives (§7) ────────────────────────────────────

  approveAccess(id: string): ProjectAccess {
    return this.accessesChanged(approveAccess(this.store, id, Date.now()))
  }

  pauseAccesses(ids?: string[]): ProjectAccess[] {
    return this.accessesChanged(pauseAccesses(this.store, ids, Date.now()))
  }

  resumeAccesses(ids?: string[]): ProjectAccess[] {
    return this.accessesChanged(resumeAccesses(this.store, ids, Date.now()))
  }

  // ── Project access and directives (SK5, SK6) ───────────────────────────────

  saveAccess(input: ProjectAccessInput): ProjectAccess {
    return this.accessesChanged(
      saveProjectAccess(this.store, input, { now: Date.now(), mintId: ulid })
    )
  }

  saveDirective(input: DirectiveInput): Directive {
    return this.accessesChanged(saveDirective(this.store, input, { now: Date.now(), mintId: ulid }))
  }

  approveDirective(id: string): Directive {
    return this.accessesChanged(approveDirective(this.store, id, Date.now()))
  }

  setDefaultDirective(id: string): Directive {
    return this.accessesChanged(setDefaultDirective(this.store, id, Date.now()))
  }

  deleteDirective(id: string): Directive {
    return this.accessesChanged(deleteDirective(this.store, id))
  }

  /** The templates the directive form's Upkeep step offers. */
  upkeepTemplates(): UpkeepTemplateInfo[] {
    return this.upkeep.infos()
  }

  /**
   * Tell the renderer, re-sync upkeep sources (a job added or removed), and
   * re-check queued runs: an active access may admit them.
   */
  private accessesChanged<T>(result: T): T {
    this.syncAccesses()
    return result
  }

  private syncAccesses(): void {
    this.upkeep.sync()
    this.requests.sync()
    this.notify('accesses')
    void this.engine.pump()
  }

  /**
   * Tell the renderer a read is stale. The feed's cards derive from runs, the
   * inbox, briefs and chains. Topics are sent once per tick, so a run that
   * finishes (`runs`, then `inbox`) costs the renderer one feed reload, not two.
   */
  notify(topic: FamiliarTopic): void {
    const flush = this.pendingTopics === null
    const pending = (this.pendingTopics ??= new Set())
    pending.add(topic)
    if (CARD_SOURCES.has(topic)) pending.add('cards')
    if (SCHEDULE_SOURCES.has(topic)) pending.add('schedules')
    if (!flush) return
    queueMicrotask(() => {
      this.pendingTopics = null
      for (const t of pending) this.deps.broadcast(FAMILIAR_IPC.changed, { topic: t })
    })
  }

  /** Stop, keeping the store on disk (§8). Idempotent. */
  dispose(reason: FamiliarDisposeReason): void {
    if (this.disposed) return
    this.disposed = true
    void this.connectors?.dispose()
    this.engine.stop()
    if (this.pumpTimer) clearInterval(this.pumpTimer)
    this.offWake?.()
    this.offBrief?.()
    this.offUpkeepBrief?.()
    this.offChainBrief?.()
    for (const off of this.offCatalog) off()
    this.upkeep.dispose()
    this.requests.dispose()
    this.eventSources.dispose()
    this.store.onRunEvent = null
    this.events.dispose()
    this.scheduler.dispose(reason === 'disabled' ? 'off' : 'quit')
    clearFamiliarToolBridge(this.engine)
    const parkReason = PARK_REASON[reason]
    const parked = parkReason ? this.store.parkRunning(parkReason) : 0
    this.handle.close()
    this.notify('status')
    if (parked) {
      this.notify('runs')
      this.notify('inbox')
    }
  }
}

/**
 * Starts the host when `familiar.enabled` turns on and disposes it when it
 * turns off. Feed it every settings change; it ignores the ones that don't
 * matter. Nothing is constructed while the flag is off.
 */
export class FamiliarHostController {
  private current: FamiliarHost | null = null
  private lastError: string | null = null
  /** The last host's look, so turning Familiar off doesn't change its face. */
  private lastAvatar: FamiliarAvatar | null = null

  constructor(
    private readonly createHost: () => FamiliarHost,
    private readonly settings: () => FamiliarSettings,
    private readonly broadcast: (channel: string, ...args: unknown[]) => void
  ) {}

  get host(): FamiliarHost | null {
    return this.current
  }

  apply(): void {
    const s = this.settings()
    if (!s['familiar.enabled']) {
      this.lastError = null
      this.stop('disabled')
      return
    }
    if (this.current) {
      this.current.syncSettings()
      return
    }
    // A failed start is reported once; turning the flag off and on retries it.
    if (this.lastError) return
    try {
      this.current = this.createHost()
      this.current.start()
      this.lastError = null
    } catch (err) {
      this.current = null
      this.lastError = err instanceof Error ? err.message : String(err)
      console.error('[familiar] host failed to start:', err)
      this.broadcast(FAMILIAR_IPC.changed, { topic: 'status' })
    }
  }

  /** Dispose the host for good (app quit). */
  stop(reason: FamiliarDisposeReason): void {
    const host = this.current
    this.current = null
    if (host) this.lastAvatar = host.avatar()
    host?.dispose(reason)
  }

  status(): FamiliarStatus {
    if (this.current) return this.current.status()
    const s = this.settings()
    return {
      enabled: s['familiar.enabled'],
      running: false,
      name: s['familiar.name'],
      role: s['familiar.role'],
      avatar: this.lastAvatar,
      activeRuns: 0,
      pendingApprovals: 0,
      nextScheduled: null,
      nextByAccess: {},
      error: this.lastError
    }
  }
}
