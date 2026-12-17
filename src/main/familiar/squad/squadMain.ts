// familiar/squad/squadMain.ts — runs the squad while `familiar.enabled`, the
// squad's master switch (spec-familiar-squad §10.1): the SquadRoster on
// `~/.kleron/familiars/` (R21), and the SquadHost on `userData/familiar/squad.db`.
// Turning Familiar on for the first time is when the built-ins appear.

import { app, powerMonitor } from 'electron'
import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import type Database from 'better-sqlite3'
import {
  isHubJob,
  SQUAD_CHANGED_CHANNEL,
  type FamiliarId,
  type Job,
  type JobParkedBy,
  type SquadEventSwitches
} from '../../../shared/familiar/squad'
import type {
  FamiliarLibraryClaimInput,
  FamiliarLibraryListFilter,
  FamiliarLibraryPinInput,
  FamiliarLibraryPromoteInput,
  FamiliarLibraryRemoveInput,
  FamiliarLibrarySaveInput
} from '../../../shared/familiar/library'
import { FAMILIAR_IPC } from '../../../shared/familiar/squad'
import { NOTIFICATIONS_IPC } from '../../../shared/notifications'
import { KANBAN_CHANGED_CHANNEL } from '../../../shared/kanban'
import type { FamiliarsSkip, SpaceTag } from '../../../shared/spaces'
import { settingsService } from '../../services/SettingsService'
import { applyMigrations } from '../../services/migrations/MigrationRunner'
import { agentSessionService } from '../../services/AgentSessionService'
import { allowAppRoot } from '../../services/projectState'
import { broadcast, onBroadcast } from '../../services/windowBroadcast'
import { getDecisionService } from '../../services/decision'
import { resolveDelegateModel } from '../../services/delegate'
import { getProviderUsageService } from '../../services/usage/providerUsageHost'
import { getSpaceEntry } from '../../ipc/spaceHandlers'
import { familiarsSkip } from '../../ipc/hubDispatchHandlers'
import { getHubChatsBackend } from '../../kleron-tools/hub'
import { setFamiliarLibraryBackend } from '../../kleron-tools/familiarLibrary'
import { setSquadAsksBackend } from '../../kleron-tools/squad'
import { resolveHubSpace } from '../../kleron-tools/spaces'
import { setExtraArtifactStoresProvider } from '../../services/artifacts/artifactProtocol'
import { DiscordConnector } from '../connectors/discord'
import { ConnectorHub, type ConnectorHubDeps } from '../connectors/hub'
import { discordPairing } from '../connectors/pairing'
import type { ConnectorConfig, SpeakerAvatar } from '../connectors/types'
import { getSecretsService, onSecretChanged, secretsReady } from '../../services/secretsHost'
import { SquadConnector } from './squadConnector'
import { SquadPings } from './squadPings'
import { appUnfocused, notify } from '../../services/notifications'
import { SQUAD_PUMP_MS, SquadHost, type AskAction } from './SquadHost'
import {
  askActions,
  claimBoardCard,
  fileBoardCard,
  jobCheckout,
  liveAttention,
  liveSpaceIds,
  moveBoardCard,
  readBoard,
  readCard,
  readJobChat,
  readPrCiDigest,
  readPrState,
  spaceRootOf,
  updateBoardCard
} from './squadHostIo'
import { carryBriefSchedule, installListIpc, listRoster, squadAboutYou } from './squadListMain'
import { SquadRoster } from './SquadRoster'
import { SquadRouting } from './SquadRouting'
import { SQUAD_ROUTE_MIN_TIMEOUT_MS } from './squadRouteJev'
import { routeSquadJobModel } from './squadModelRouting'
import { SquadSchedules } from './squadSchedules'
import { SquadStore, type FamiliarDb } from './SquadStore'
import { FamiliarLibraryService } from './FamiliarLibraryService'
import { historyCutoff } from '../../services/historyRetention'
import { familiarsDir, setSquadReadOnlyCheck, setSquadSpendCheck } from './squadGate'
import { releaseSquadHooks, squadWorktreeOf } from './squadHooks'
import { verifyFlow } from '../../services/checks/verifyFlowMain'
import { squadHubJobOf, squadThreadOf } from './squadThreads'
import { askWindow, installThreadIpc, startThreads, type RunningThreads } from './squadThreadsMain'
import { handleIpc } from '../../ipc/typedIpc'

const nodeRequire = createRequire(__filename)

const squadSql = import.meta.glob('./sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

interface Running {
  roster: SquadRoster
  host: SquadHost
  library: FamiliarLibraryService
  routing: SquadRouting
  threads: RunningThreads
  schedules: SquadSchedules
  /** The chat app (spec-familiar-squad §8): the hub that talks to Discord, and the squad's side of it. */
  chatHub: ConnectorHub
  chatApp: SquadConnector
  close(): void
}

/** Each Familiar's avatar render, as the window last drew it (U30). Kept across a squad restart. */
const avatarRenders = new Map<FamiliarId, SpeakerAvatar>()

/** The squad's event set (WS37-25, U32), read per call so an edit applies at once. */
function squadEvents(): SquadEventSwitches {
  return {
    'needs-you': settingsService.get('familiar.notify.needsYou'),
    brief: settingsService.get('familiar.notify.brief'),
    done: settingsService.get('familiar.notify.done'),
    stuck: settingsService.get('familiar.notify.stuck')
  }
}

/** The chat app's settings, read per call so an edit applies at once. */
function chatAppConfig(): ConnectorConfig {
  return {
    enabled: settingsService.get('familiar.connector.enabled'),
    provider: settingsService.get('familiar.connector.provider')
  }
}

const discordToken = (): string => getSecretsService().get('familiar.connector.discord.token')

/** squad.db's chat app rows, as the hub reads them. */
function chatAppStore(store: SquadStore): ConnectorHubDeps['store'] {
  let toldRefused = false
  return {
    ...store.connector,
    // Refused once a session, said once (WS38-1): Familiars post through the bot until fixed.
    canSaveConnectorWebhook: () => {
      if (store.connector.canSaveConnectorWebhook()) {
        toldRefused = false
        return true
      }
      if (!toldRefused) {
        toldRefused = true
        broadcast(NOTIFICATIONS_IPC.toast, {
          title: "Familiars can't post as themselves in Discord",
          description:
            "Kleron won't keep a webhook token unencrypted: no system keyring is reachable and the plaintext fallback is off. Set up a keyring, or allow the fallback in Settings. The bot posts for them until then.",
          color: 'error',
          icon: 'i-lucide-key-round'
        })
      }
      return false
    }
  }
}

let running: Running | null = null
let unsubscribe: (() => void) | null = null
let installed = false
/** Quit came first: the squad must not start after {@link disposeSquad}. */
let disposed = false
/** The weekly allowance as last seen, to spot a raise. */
let allowance: number | null = null
/** Whether queueWhilePaused was on, to sweep waiting Agent To Do cards when flipped on. */
let queueWhilePausedSetting: boolean | null = null

/**
 * squad.db and its WAL files, readable by the owner only (WS38-1): it holds
 * the Familiars' webhooks. SQLite creates `-wal` and `-shm` with the main
 * file's mode, so tightening it first covers files made later; ones left
 * from an earlier launch are tightened here too.
 */
function restrictSquadDb(file: string): void {
  fs.closeSync(fs.openSync(file, 'a', 0o600))
  for (const f of [file, `${file}-wal`, `${file}-shm`]) {
    try {
      fs.chmodSync(f, 0o600)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(`[squad] couldn't make ${path.basename(f)} owner-only:`, err)
      }
    }
  }
}

function openSquadDb(): Database.Database {
  const file = path.join(app.getPath('userData'), 'familiar', 'squad.db')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  restrictSquadDb(file)
  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db: Database.Database = new BetterSqlite3(file)
  try {
    db.pragma('journal_mode = WAL')
    // A replaced webhook token is zeroed, not left in a free page (WS38-1).
    db.pragma('secure_delete = ON')
    applyMigrations(db, squadSql)
  } catch (err) {
    db.close()
    throw err
  }
  return db
}

function startSquad(): Running {
  const roster = new SquadRoster(familiarsDir())
  // Routing waits for the first load: an empty squad would leave every card unrouted.
  let rosterReady = false
  roster
    .start()
    .catch((err) => console.warn('[squad] the roster failed to start:', err))
    .finally(() => {
      rosterReady = true
      // The window's Familiar list (threads, !name) reads the roster now it's loaded.
      changed()
      sweep([...liveSpaceIds(), ...routing.openSpaces()])
      // Spaces reopen at launch before this, so a slot missed while quit has where to run.
      syncSchedules()
      void carryBriefSchedule(roster)
    })
  const db = openSquadDb()
  const store = new SquadStore(db as unknown as FamiliarDb, getSecretsService())
  // Finished history past `storage.historyRetentionDays` goes, as the route log's does (WS48-5).
  try {
    const removed = store.prune(historyCutoff())
    if (removed) console.log('[squad] pruned old history', { removed })
  } catch (err) {
    console.warn('[squad] history prune failed:', err)
  }

  // Routes and jobs push one refetch signal; a host change can be a pickup.
  let reconcileTimer: ReturnType<typeof setTimeout> | null = null
  const pauseCount = (): number => {
    const p = store.pauses()
    return (p.squad ? 1 : 0) + p.familiars.size
  }
  let lastPauseCount = pauseCount()
  const changed = (): void => broadcast(SQUAD_CHANGED_CHANNEL)
  const reconcileSoon = (): void => {
    changed()
    // Resuming a pause lets Agent To Do cards that waited while paused route right away (SH3).
    const nextPauseCount = pauseCount()
    const resumed = nextPauseCount < lastPauseCount
    lastPauseCount = nextPauseCount
    if (resumed) {
      sweep([...liveSpaceIds(), ...routing.openSpaces()])
      return
    }
    if (reconcileTimer) return
    reconcileTimer = setTimeout(() => {
      reconcileTimer = null
      sweep(routing.openSpaces())
    }, 200)
  }

  // The chat app (spec-familiar-squad §8, U30, U31). Built before the host so
  // every change below can post; the answers reach the host and routing lazily.
  const chatHub: ConnectorHub = new ConnectorHub({
    store: chatAppStore(store),
    settings: chatAppConfig,
    platform: (provider) => (provider === 'discord' ? discordPairing(discordToken()) : null),
    createAdapter: (provider, ctx) =>
      provider === 'discord' ? new DiscordConnector({ token: discordToken(), ctx }) : null,
    name: () => 'Kleron',
    speakers: () => chatApp.speakers(),
    onLive: () => chatApp.syncSoon(),
    changed: () => broadcast(FAMILIAR_IPC.changed, { topic: 'connector' }),
    inbound: (event, binding) => chatApp.inbound(event, binding)
  })
  const chatApp: SquadConnector = new SquadConnector({
    hub: chatHub,
    store,
    squad: () => roster.squad,
    avatar: (familiar) => avatarRenders.get(familiar),
    settings: () => ({
      events: squadEvents(),
      answerAsks: settingsService.get('familiar.connector.answerAsks')
    }),
    // Needs you's own answers: the same calls as squad:act-ask, act-asks, answer-route and stuck-to-todo.
    answer: {
      act: (askId, action) => host.actOnAsk(askId, action),
      actMany: (askIds, action) => host.actOnAsks(askIds, action),
      route: (askId, familiar) => routing.answer(askId, familiar),
      toTodo: (jobId) => routing.moveStuckToTodo(jobId)
    },
    routedTo: (askId) => store.listRoutes().find((r) => r.askId === askId)?.familiar ?? null,
    deliver: (text, familiar) => askWindow(text, familiar, true)
  })

  // ntfy and the OS (WS37-25, §8): the same event set, through WS34's layer.
  const pings = new SquadPings({
    store,
    squad: () => roster.squad,
    events: squadEvents,
    focused: () => !appUnfocused(),
    spaceName: (spaceId) => getSpaceEntry(spaceId)?.name,
    notify: (req) => notify(req),
    say: (familiar, text) => {
      chatApp.say(familiar, text).catch((err) => {
        console.warn(
          '[squad:chat-say] chat app line failed:',
          err instanceof Error ? err.message : err
        )
      })
    }
  })

  const library = new FamiliarLibraryService({
    db: db as FamiliarDb,
    personalBaseDir: path.join(app.getPath('userData'), 'squad', 'library'),
    spaceRoot: spaceRootOf,
    onChange: changed
  })

  const host = new SquadHost({
    store,
    squad: () => roster.squad,
    caps: () => ({
      maxDomains: settingsService.get('familiar.squad.maxDomains'),
      maxConcurrent: settingsService.get('familiar.squad.maxConcurrent'),
      allowanceUsdPerWeek: settingsService.get('familiar.squad.allowanceUsdPerWeek'),
      quotaReserve: settingsService.get('familiar.squad.quotaReserve'),
      maxTries: settingsService.get('familiar.squad.maxTries')
    }),
    defaults: () => ({
      defaultAgent: settingsService.get('familiar.squad.defaultAgent'),
      defaultEffort: settingsService.get('familiar.squad.defaultEffort'),
      chatDefaultModel: settingsService.get('chat.defaultModel')
    }),
    routeModel: (job, familiar) =>
      routeSquadJobModel(job, familiar, {
        enabled: () =>
          settingsService.get('familiar.squad.smartRouting') &&
          settingsService.get('agents.delegator.router.enabled'),
        resolveDelegate: (opts) => resolveDelegateModel(opts),
        spaceRoot: (spaceId) => spaceRootOf(spaceId) ?? undefined
      }),
    space: getSpaceEntry,
    familiarsSkip,
    card: readCard,
    verifies: (spaceId) => verifyFlow.verifies(spaceRootOf(spaceId)),
    updateCard: updateBoardCard,
    aboutYou: squadAboutYou(),
    playbooks: roster,
    library,
    fileCard: async (spaceId, input) => {
      const card = await fileBoardCard(spaceId, input)
      // Route it now, after the host records the hand-off, not on the board watcher's beat.
      setTimeout(() => sweep([spaceId]), 0)
      return card
    },
    dispatch: (input) => {
      const backend = getHubChatsBackend()
      return backend
        ? backend.dispatch(input)
        : Promise.resolve({ ok: false as const, error: 'The Kleron window is not ready.' })
    },
    dispatchHub: (input) => {
      const backend = getHubChatsBackend()
      return backend?.dispatchHub
        ? backend.dispatchHub(input)
        : Promise.resolve({ ok: false as const, error: 'The Kleron window is not ready.' })
    },
    attention: liveAttention,
    readChat: readJobChat,
    stopChat: (chatId) => agentSessionService.interrupt(chatId),
    endChat: (chatId) => agentSessionService.stop(chatId),
    releaseWorktree: releaseSquadHooks,
    usage: getProviderUsageService(),
    act: askActions,
    prState: readPrState,
    prCiDigest: readPrCiDigest,
    onChange: () => {
      reconcileSoon()
      chatApp.syncSoon()
      pings.sweep()
    },
    // Card jobs move their card (R27), and the thread hears of it (R25). Routing
    // and threads are built just below; no job changes before start().
    onJobState: (job, from, before) => {
      routing.jobChanged(job, from)
      threads.onJobState(job, from, before)
      pings.jobChanged(job, from)
      if (from === 'running' && job.state === 'in-review') verifyFlow.resumeDeferred(job.id)
      if (from === 'running' && job.state !== 'running') chatApp.flushJob(job.id)
      if (isHubJob(job) && job.state === 'done' && from === 'running') deliverBrief(job)
    },
    onAsk: (rec, job) => threads.onAsk(rec, job)
  })
  // Why Agent To Do pickups skip a space (switched off, no git). Routing reads
  // it synchronously, so each sweep refreshes it for its spaces first.
  const skips = new Map<string, FamiliarsSkip | null>()
  const routing = new SquadRouting({
    store,
    host,
    squad: () => roster.squad,
    takesCards: (spaceId) => !skips.get(spaceId),
    queueWhilePaused: () => settingsService.get('familiar.squad.queueWhilePaused'),
    caps: () => ({
      maxDomains: settingsService.get('familiar.squad.maxDomains'),
      routingConfidence: settingsService.get('familiar.squad.routingConfidence')
    }),
    board: readBoard,
    moveCard: moveBoardCard,
    updateCard: updateBoardCard,
    claimCard: claimBoardCard,
    decide: (req) =>
      getDecisionService().decide({
        ...req,
        timeoutMs: Math.max(
          req.timeoutMs ?? 0,
          settingsService.get('decision.timeoutMs'),
          SQUAD_ROUTE_MIN_TIMEOUT_MS
        )
      }),
    onChange: () => {
      changed()
      chatApp.syncSoon()
      pings.sweep()
    }
  })
  const threads = startThreads({ roster, host, routing })

  /**
   * Today's brief landed (U36). The thread line carries it and the Squad box
   * pins it. Whenever the chat app is paired, it posts there whole, as the
   * Familiar. The ntfy and OS ping is SquadPings', on its own "brief" switch.
   */
  const deliverBrief = (job: Job): void => {
    const brief = store.briefFor(job.id)
    if (!brief) return
    chatApp
      .say(job.familiar, brief.body)
      .catch((err) => console.warn('[squad] posting the brief to the chat app failed:', err))
  }
  // Schedule triggers (WS37-18). They wait for the roster: an empty squad would
  // drop every source, and a slot missed while quit would never catch up.
  const schedules = new SquadSchedules({
    store: store.schedules,
    squad: () => roster.squad,
    spaces: liveSpaceIds,
    canRunJobs: async (spaceId) => (await familiarsSkip(spaceId)) === null,
    startJob: (input) => host.startJob(input),
    isPaused: (familiar) => {
      if (settingsService.get('familiar.squad.queueWhilePaused')) return false
      const pauses = store.pauses()
      return pauses.squad || pauses.familiars.has(familiar)
    },
    onChange: changed
  })
  const syncSchedules = (): void => {
    if (!rosterReady || running?.schedules !== schedules) return
    schedules.sync()
    void schedules.tick()
  }
  const scheduleTimer = setInterval(() => void schedules.tick(), SQUAD_PUMP_MS)
  // JS timers stop while the machine sleeps; the scheduler compares slots with squad.db.
  const wake = (): void => void schedules.wake()
  powerMonitor.on('resume', wake)
  powerMonitor.on('unlock-screen', wake)
  const sweep = (spaceIds: string[]): void => {
    const ids = [...new Set(spaceIds)]
    void Promise.all(
      // an unreadable setting is stored as null (not skipped), so the space keeps working
      ids.map(async (id) => skips.set(id, await familiarsSkip(id).catch(() => null)))
    ).then(() => {
      // sweep never rejects: it logs a space it couldn't read
      if (rosterReady && running?.routing === routing) void routing.sweep(ids)
    })
  }

  const offBoards = onBroadcast((channel, args) => {
    // A space switched back on picks up the cards waiting in its Agent To Do.
    if (channel === 'spaces:changed') return sweep(liveSpaceIds())
    // A card enters Agent To Do on a board write in a live space (R9).
    if (channel !== KANBAN_CHANGED_CHANNEL) return
    const tag = args[0] as Partial<SpaceTag> | undefined
    sweep([...(tag?.spaceIds ?? liveSpaceIds()), ...routing.openSpaces()])
  })
  // A Familiar switched on can take what nobody could, and an edited schedule moves.
  const offRoster = roster.onChanged(() => {
    changed()
    sweep(liveSpaceIds())
    syncSchedules()
    // A renamed or newly switched-on Familiar gets its webhook.
    void chatHub.prepareSpeakers()
  })

  host.start()
  // Webhook tokens decrypt (and plaintext ones encrypt, WS38-1) before the
  // chat app reads one; a token not decrypted yet would make a new webhook.
  void store.connector
    .loadConnectorWebhooks()
    .then((moved) => {
      if (!moved) return
      console.log(`[squad] encrypted ${moved} webhook token(s) kept as plaintext`)
      // Older WAL frames may still hold the plaintext rows: fold them in and empty it.
      db.pragma('wal_checkpoint(TRUNCATE)')
    })
    .catch((err) => console.warn('[squad] loading webhook tokens failed:', err))
    .finally(() => void chatHub.sync())
  setSquadAsksBackend(host)
  setFamiliarLibraryBackend({
    library,
    resolveCaller: ({ cwd, conversationId }) => {
      const worktree = squadWorktreeOf(cwd)?.root
      const job = host.jobFor({ chatId: conversationId, worktree })
      if (job) {
        return { familiarId: job.familiar, spaceId: isHubJob(job) ? null : job.spaceId }
      }
      const thread = squadThreadOf(conversationId)
      if (thread) return { familiarId: thread.id, spaceId: null }
      const hubJob = squadHubJobOf(conversationId)
      if (hubJob) return { familiarId: hubJob.id, spaceId: null }
      return null
    },
    resolveSpace: (space) => {
      const resolved = resolveHubSpace(space, 'read')
      return 'error' in resolved ? resolved : { id: resolved.entry.id }
    }
  })
  setExtraArtifactStoresProvider(() => library.personalArtifactStores())
  setSquadSpendCheck((worktree) => host.canSpend(worktree))
  // Read live, so an edit to `code:` applies to the next session (R35).
  setSquadReadOnlyCheck(
    (familiar) => roster.squad.familiars.find((f) => f.id === familiar)?.code === false
  )
  // Verify (WS43-9, SH10): a finished job's card runs its checks in the job's worktree; a fail re-briefs it.
  verifyFlow.setSquad({
    jobFor: (pmRoot, cardId) => {
      const targetRoot = path.resolve(pmRoot)
      const job = store
        .listJobs(['running', 'in-review', 'done'])
        .filter((j) => {
          if (j.cardId !== cardId) return false
          const root = spaceRootOf(j.spaceId)
          return root !== null && path.resolve(root) === targetRoot
        })
        .pop()
      if (!job) return null
      return {
        jobId: job.id,
        dir: jobCheckout(job),
        ...(job.state === 'running' ? { running: true } : {})
      }
    },
    passed: (jobId) => host.verifyPassed(jobId),
    failed: (jobId, digest) => host.verifyFailed(jobId, digest, { source: 'local' })
  })
  return {
    roster,
    host,
    library,
    routing,
    threads,
    schedules,
    chatHub,
    chatApp,
    close: () => {
      pings.dispose()
      chatApp.dispose()
      void chatHub.dispose()
      if (reconcileTimer) clearTimeout(reconcileTimer)
      clearInterval(scheduleTimer)
      powerMonitor.off('resume', wake)
      powerMonitor.off('unlock-screen', wake)
      threads.close()
      routing.dispose()
      offBoards()
      offRoster()
      setSquadAsksBackend(null)
      setFamiliarLibraryBackend(null)
      setExtraArtifactStoresProvider(null)
      setSquadSpendCheck(null)
      setSquadReadOnlyCheck(null)
      verifyFlow.setSquad(null)
      roster.stop()
      db.close()
      changed()
    }
  }
}

function stopSquad(reason: 'quit' | 'off'): void {
  if (!running) return
  running.schedules.dispose(reason)
  running.host.dispose(reason)
  running.close()
  running = null
}

function apply(): void {
  const on = settingsService.get('familiar.enabled')
  if (on && !running) {
    try {
      running = startSquad()
    } catch (err) {
      console.warn('[squad] failed to start:', err)
    }
  } else if (!on && running) {
    stopSquad('off')
  }
  // The chat app follows its own switch and provider; Answer Asks changes the buttons.
  if (running) {
    void running.chatHub.sync()
    running.chatApp.syncSoon()
  }
  // A raise lets the jobs the allowance held start now, not on the pump's next beat (U18).
  const next = settingsService.get('familiar.squad.allowanceUsdPerWeek')
  if (running && allowance !== null && next > allowance) void running.host.pump()
  allowance = next
  // Turning queueWhilePaused on lets paused Agent To Do cards route immediately (SH3).
  const nextQueuePaused = settingsService.get('familiar.squad.queueWhilePaused')
  if (running && queueWhilePausedSetting === false && nextQueuePaused) {
    void running.routing.sweep([...liveSpaceIds(), ...running.routing.openSpaces()])
  }
  queueWhilePausedSetting = nextQueuePaused
}

export function installSquad(): void {
  if (installed) return
  installed = true
  // The domain files live outside every repo (R21), and Kleron's editor opens them.
  allowAppRoot(familiarsDir())
  // The chat app token was saved or cleared: unpair (a new token is a new bot) and reconnect.
  onSecretChanged((key) => {
    if (key === 'familiar.connector.discord.token') void running?.chatHub.tokenChanged('discord')
  })
  // The squad starts once secrets are decrypted (the chat app reads its token at
  // start); boot doesn't wait for that (WS48-2). The IPC below answers "off" until then.
  void secretsReady().then(() => {
    if (disposed) return
    unsubscribe = settingsService.onChange(apply)
    apply()
    if (!running) void carryBriefSchedule(listRoster())
  })
  // The board's squad chips (U4), the drop on an avatar (R9), and your answer to a route ask (R10).
  handleIpc('squad:board', (_e, spaceId: string) => running?.routing.views(spaceId) ?? [])
  handleIpc(
    'squad:assign',
    async (_e, input: { spaceId: string; cardIds: string[]; familiar: FamiliarId }) => {
      const routing = running?.routing
      if (!routing) throw new Error('The squad is off: turn on Familiar first.')
      await routing.assign(input.spaceId, input.cardIds, input.familiar)
    }
  )
  handleIpc('squad:answer-route', async (_e, input: { askId: string; familiar: FamiliarId }) => {
    const routing = running?.routing
    if (!routing) throw new Error('The squad is off: turn on Familiar first.')
    await routing.answer(input.askId, input.familiar)
  })
  // Needs you's answers (R23, U2): Send, Delete, Allow once, Keep, Dismiss; and a stuck
  // job's ways out (U17): Give a hint and retry, Move to To Do.
  handleIpc('squad:act-ask', (_e, input: { id: string; action: AskAction; draft?: string }) => {
    const host = running?.host
    if (!host) throw new Error('The squad is off: turn on Familiar first.')
    return host.actOnAsk(input.id, input.action, input.draft)
  })
  handleIpc('squad:act-asks', (_e, input: { ids: string[]; action: AskAction }) => {
    const host = running?.host
    if (!host) throw new Error('The squad is off: turn on Familiar first.')
    return host.actOnAsks(input.ids, input.action)
  })
  handleIpc('squad:retry-job', (_e, input: { jobId: string; hint: string }) => {
    const host = running?.host
    if (!host) throw new Error('The squad is off: turn on Familiar first.')
    host.retryJob(input.jobId, input.hint)
  })
  handleIpc('squad:stuck-to-todo', async (_e, input: { jobId: string }) => {
    const routing = running?.routing
    if (!routing) throw new Error('The squad is off: turn on Familiar first.')
    await routing.moveStuckToTodo(input.jobId)
  })
  // The job chat (WS37-13): its header reads the job, and Stop and Take over (U14) end it.
  handleIpc('squad:job', (_e, jobId: string) => running?.host.job(jobId) ?? null)
  handleIpc('squad:stop-job', (_e, input: { jobId: string }) => {
    const host = running?.host
    if (!host) throw new Error('The squad is off: turn on Familiar first.')
    return host.stopJob(input.jobId)
  })
  handleIpc('squad:take-over', (_e, input: { jobId: string }) => {
    const host = running?.host
    if (!host) throw new Error('The squad is off: turn on Familiar first.')
    return host.takeOver(input.jobId)
  })
  // Parked jobs (SH4): list, cancel individual, or clear in bulk.
  handleIpc(
    'squad:list-parked',
    (_e, familiar?: FamiliarId) => running?.host.listParkedJobs(familiar) ?? []
  )
  handleIpc('squad:cancel-job', (_e, input: { jobId: string }) => {
    const host = running?.host
    if (!host) throw new Error('The squad is off: turn on Familiar first.')
    return host.cancelJob(input.jobId)
  })
  handleIpc(
    'squad:clear-parked',
    (_e, input?: { familiar?: FamiliarId; reasons?: JobParkedBy[] }) => {
      const host = running?.host
      if (!host) throw new Error('The squad is off: turn on Familiar first.')
      return host.clearParkedJobs(input)
    }
  )
  // Familiar Library (spec-familiar-polish-2 FP4, WS60-5).
  handleIpc('squad:library-list', (_e, filter: FamiliarLibraryListFilter) =>
    running ? running.library.list(filter) : []
  )
  handleIpc('squad:library-read', (_e, id: string) => (running ? running.library.read(id) : null))
  handleIpc('squad:library-save', (_e, input: FamiliarLibrarySaveInput) => {
    const library = running?.library
    if (!library) throw new Error('The squad is off: turn on Familiar first.')
    return library.save(input)
  })
  handleIpc('squad:library-claim', (_e, input: FamiliarLibraryClaimInput) => {
    const library = running?.library
    if (!library) throw new Error('The squad is off: turn on Familiar first.')
    return library.claim(input)
  })
  handleIpc('squad:library-pin', (_e, input: FamiliarLibraryPinInput) => {
    const library = running?.library
    if (!library) throw new Error('The squad is off: turn on Familiar first.')
    return library.pin(input.id, input.pinned)
  })
  handleIpc('squad:library-promote', (_e, input: FamiliarLibraryPromoteInput) => {
    const library = running?.library
    if (!library) throw new Error('The squad is off: turn on Familiar first.')
    return library.promoteToSpace(input)
  })
  handleIpc('squad:library-remove', (_e, input: FamiliarLibraryRemoveInput) => {
    const library = running?.library
    if (!library) throw new Error('The squad is off: turn on Familiar first.')
    return library.remove(input)
  })
  // Each Familiar's Hub thread (R25), !name and routed messages (R12).
  installThreadIpc(() => running)
  handleIpc('squad:avatar-renders', (_e, renders: { familiar: FamiliarId; png: string }[]) =>
    setAvatarRenders(Array.isArray(renders) ? renders : [])
  )
  installListIpc(() => running)
  installChatAppIpc()
  // A test seam for starting a job by hand, as a harness needs (a long job on cue).
  // The app's own starts are cards, thread messages and schedules (WS37-18).
  if (!app.isPackaged) {
    handleIpc(
      'squad:dev-start-job',
      (_e, input: { familiar: string; space: string; cardId?: string; message?: string }) => {
        const host = running?.host
        if (!host) throw new Error('The squad is off: turn on Familiar first.')
        const resolved = resolveHubSpace(input.space, 'read')
        if ('error' in resolved) throw new Error(resolved.error)
        return host.startJob({
          familiar: input.familiar,
          spaceId: resolved.entry.id,
          cardId: input.cardId,
          message: input.message
        })
      }
    )
  }
}

/** The loaded squad, or null while Familiar is off. */
export function getSquadRoster(): SquadRoster | null {
  return running?.roster ?? null
}

/** The squad host, or null while Familiar is off. */
export function getSquadHost(): SquadHost | null {
  return running?.host ?? null
}

/** Settings → Squad → Chat app (spec-familiar-squad §8): it drives the running squad's hub. */
function installChatAppIpc(): void {
  const chatHub = (): ConnectorHub => {
    const hub = running?.chatHub
    if (!hub) {
      throw new Error(
        'Familiars are off. Activate Familiars in Settings → Squad to use the chat app.'
      )
    }
    return hub
  }
  handleIpc(FAMILIAR_IPC.connectorStatus, () => chatHub().overview())
  handleIpc(FAMILIAR_IPC.connectorPair, () => chatHub().pair())
  handleIpc(FAMILIAR_IPC.connectorUnpair, () => chatHub().unpair())
  handleIpc(FAMILIAR_IPC.connectorTest, () => chatHub().sendTest())
}

/**
 * The window's avatar renders (U30): Discord can't draw the kit's SVG, so the
 * window rasterizes each Familiar's look and main uploads it to its webhook.
 */
function setAvatarRenders(renders: { familiar: FamiliarId; png: string }[]): void {
  let changedAny = false
  for (const { familiar, png } of renders) {
    if (typeof familiar !== 'string' || typeof png !== 'string' || !png) continue
    const key = createHash('sha1').update(png).digest('hex').slice(0, 16)
    if (avatarRenders.get(familiar)?.key === key) continue
    avatarRenders.set(familiar, { key, png })
    changedAny = true
  }
  if (changedAny) void running?.chatHub.prepareSpeakers()
}

/** Park running jobs and stop (call on app quit). They resume on the next launch. */
export function disposeSquad(): void {
  disposed = true
  unsubscribe?.()
  unsubscribe = null
  stopSquad('quit')
}
