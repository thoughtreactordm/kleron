// familiar/squad/squadMain.ts — runs the squad while `familiar.enabled`, the
// squad's master switch (spec-familiar-squad §10.1): the SquadRoster on
// `~/.kleron/familiars/` (R21), and the SquadHost on `userData/familiar/squad.db`.
// Turning Familiar on for the first time is when the built-ins appear.

import { app, powerMonitor } from 'electron'
import { execFile } from 'child_process'
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import type Database from 'better-sqlite3'
import {
  DOMAIN_CAP_HINT,
  HUB_JOB_SPACE,
  OPEN_JOB_STATES,
  isHubJob,
  SQUAD_CHANGED_CHANNEL,
  type FamiliarDraftCheck,
  type FamiliarId,
  type Job,
  type JobPrState,
  type SquadAvatar,
  type SquadEventSwitches,
  type SquadEventTrigger,
  type SquadList,
  type SquadMemoryItem,
  type SquadMemoryScope
} from '../../../shared/familiar/squad'
import { FAMILIAR_IPC } from '../../../shared/familiar/squad'
import { NOTIFICATIONS_IPC } from '../../../shared/notifications'
import { AGENT_TODO_STATUS, KANBAN_CHANGED_CHANNEL, type KanbanCard } from '../../../shared/kanban'
import type { FamiliarsSkip, SpaceTag } from '../../../shared/spaces'
import { settingsService } from '../../services/SettingsService'
import { hostCompletion } from '../../services/delegate'
import { DETACHED_TASK_OWNER_PREFIX } from '../../../shared/streamEvents'
import { applyMigrations } from '../../services/migrations/MigrationRunner'
import { agentSessionService } from '../../services/AgentSessionService'
import { kanbanServiceFor } from '../../services/KanbanService'
import { workstreamService } from '../../services/WorkstreamService'
import { allowAppRoot } from '../../services/projectState'
import { WikiService } from '../../services/WikiService'
import {
  getConversation,
  getConversationCostUsd,
  getMessagesByConversation
} from '../../services/ChatDatabase'
import { SCRATCH_PROJECT_KEY } from '../../services/chatDbRouting'
import { getSpacePmRoot, listLiveSpaces } from '../../services/projectState'
import { broadcast, onBroadcast } from '../../services/windowBroadcast'
import { getDecisionService } from '../../services/decision'
import { getProviderUsageService } from '../../services/usage/providerUsageHost'
import { getSpaceEntry } from '../../ipc/spaceHandlers'
import { familiarsSkip } from '../../ipc/hubDispatchHandlers'
import { dispatchReport, getHubChatsBackend, type DispatchedChat } from '../../kleron-tools/hub'
import { setSquadAsksBackend } from '../../kleron-tools/squad'
import { resolveHubSpace, spacePmRoot, spaceStatusReport } from '../../kleron-tools/spaces'
import { runGh } from '../github'
import { DiscordConnector } from '../connectors/discord'
import { ConnectorHub, type ConnectorHubDeps } from '../connectors/hub'
import { discordPairing } from '../connectors/pairing'
import type { ConnectorConfig, SpeakerAvatar } from '../connectors/types'
import { getSecretsService, onSecretChanged, secretsReady } from '../../services/secretsHost'
import { SquadConnector } from './squadConnector'
import { SquadPings } from './squadPings'
import { appUnfocused, notify } from '../../services/notifications'
import { postCommand } from './squadAsks'
import {
  SQUAD_PUMP_MS,
  SquadHost,
  type AskAction,
  type HandoffInput,
  type JobChatState,
  type SquadAskActions,
  type SquadCard
} from './SquadHost'
import { BUILT_IN_FAMILIARS, CID_BRIEF_SECTION } from './builtIns'
import type { BriefAttention } from './crossSpaceBrief'
import { checkDraft, draftPrompt, fileFromReply, type DraftContext } from './draftFamiliar'
import { withOn } from './familiarFile'
import { SquadMemory } from './SquadMemory'
import { SquadRoster } from './SquadRoster'
import { SquadRouting, type RoutingCard } from './SquadRouting'
import { SquadSchedules } from './squadSchedules'
import { SquadStore, type FamiliarDb } from './SquadStore'
import { historyCutoff } from '../../services/historyRetention'
import { familiarsDir, setSquadReadOnlyCheck, setSquadSpendCheck } from './squadGate'
import { releaseSquadHooks, squadWorktreeOf } from './squadHooks'
import { landOnBase } from './landJob'
import { assignTaskToConversation } from '../../services/TaskWorktreeService'
import { boundTaskIdCache } from '../../kleron-tools/conversation'
import { startVerifyOnEntry, verifyFlow } from '../../services/checks/verifyFlowMain'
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

function readCard(spaceId: string, cardId: string): SquadCard | null {
  const entry = getSpaceEntry(spaceId)
  const pmRoot = entry ? spacePmRoot(entry) : null
  if (!pmRoot) return null
  const card = kanbanServiceFor(pmRoot).getCard(cardId)
  if (!card) return null
  return { ...toSquadCard(card), ...workstreamOf(pmRoot, card.workstream) }
}

/**
 * The card's workstream integration branch, where its job lands, and its spec,
 * where a planning job plans. Unreadable reads as none.
 */
function workstreamOf(
  pmRoot: string,
  tag: string | undefined
): Pick<SquadCard, 'integrationBranch' | 'workstreamSpec'> {
  if (!tag) return {}
  try {
    const ws = workstreamService.forRoot(pmRoot).getWorkstream(tag)
    return {
      ...(ws?.integrationBranch ? { integrationBranch: ws.integrationBranch } : {}),
      ...(ws?.spec ? { workstreamSpec: ws.spec } : {})
    }
  } catch (err) {
    console.warn(`[squad] reading workstream ${tag} failed:`, err)
    return {}
  }
}

function toSquadCard(card: KanbanCard): SquadCard {
  return {
    id: card.taskId,
    ...(card.workstreamId ? { ref: card.workstreamId } : {}),
    ...(card.workstream ? { workstream: card.workstream } : {}),
    ...(card.labels?.length ? { labels: card.labels } : {}),
    ...(card.specRef ? { specRef: card.specRef } : {}),
    title: card.title,
    body: card.body
  }
}

/** A hand-off card into the space's Agent To Do (R32). */
function fileBoardCard(spaceId: string, input: HandoffInput): SquadCard {
  const entry = getSpaceEntry(spaceId)
  const pmRoot = entry ? spacePmRoot(entry) : null
  if (!pmRoot) throw new Error("The job's space can't be found, so there is no board to file on.")
  // Creating the card sets the board up when it has none yet.
  const card = kanbanServiceFor(pmRoot).createCard({
    title: input.title,
    body: input.body,
    status: AGENT_TODO_STATUS,
    ...(input.workstream ? { workstream: input.workstream } : {}),
    ...(input.labels ? { labels: input.labels } : {})
  })
  return toSquadCard(card)
}

function spaceBoard(spaceId: string): ReturnType<typeof kanbanServiceFor> | null {
  const entry = getSpaceEntry(spaceId)
  const pmRoot = entry ? spacePmRoot(entry) : null
  if (!pmRoot) return null
  const svc = kanbanServiceFor(pmRoot)
  return svc.isInitialized() ? svc : null
}

function readBoard(spaceId: string): RoutingCard[] | null {
  const svc = spaceBoard(spaceId)
  if (!svc) return null
  return svc.listCards().map((c) => ({
    id: c.taskId,
    status: c.status,
    title: c.title,
    body: c.body,
    labels: c.labels,
    ...(c.workstream ? { workstream: c.workstream } : {}),
    ...(c.workstreamId ? { ref: c.workstreamId } : {}),
    ...(c.dependsOn?.length ? { dependsOn: c.dependsOn } : {})
  }))
}

function spaceRootOf(spaceId: string): string | null {
  const entry = getSpaceEntry(spaceId)
  return entry ? spacePmRoot(entry) : null
}

/** A finished job's card moved into Verify runs its checks (K42). */
function moveBoardCard(spaceId: string, cardId: string, status: string): void {
  const svc = spaceBoard(spaceId)
  if (!svc) throw new Error("That space's board can't be read.")
  const previousStatus = svc.getCard(cardId)?.status
  startVerifyOnEntry(svc.moveCard(cardId, status), previousStatus, spaceRootOf(spaceId))
}

/** Check a card out to a chat, as `kleron_kanban_assign_to_me` does (U14). */
function claimBoardCard(spaceId: string, cardId: string, chatId: string): void {
  const entry = getSpaceEntry(spaceId)
  const pmRoot = entry ? spacePmRoot(entry) : null
  if (!pmRoot) throw new Error("That space's board can't be read.")
  assignTaskToConversation(pmRoot, { taskId: cardId, conversationId: chatId, reassign: true })
  // The card-bound task tools resolve it from this chat now.
  boundTaskIdCache.set(chatId, cardId)
}

/** Live spaces: where a card can enter Agent To Do. */
const liveSpaceIds = (): string[] => listLiveSpaces().map((s) => s.id)

/** The messages a Hub job's read takes: the tail holds its prompt and its reply. */
const HUB_JOB_TAIL = 24

/**
 * A Hub job's chat (U34), from the Hub's own db. The Hub sends no status
 * report, so a turn the session journal holds open reads as running.
 */
function readHubJobChat(chatId: string): JobChatState | null {
  const conversation = getConversation(SCRATCH_PROJECT_KEY, chatId)
  if (conversation?.origin?.kind !== 'squad-job') return null
  const { messages } = getMessagesByConversation(SCRATCH_PROJECT_KEY, chatId, {
    limit: HUB_JOB_TAIL
  })
  // The Hub is never closed: a chat with no reply yet is starting, not orphaned.
  const chat: DispatchedChat = { conversation, spaceId: HUB_JOB_SPACE, spaceName: null, messages }
  const turn = agentSessionService.getActiveTurn(chatId)
  const lastAgent = [...messages].reverse().find((m) => m.role === 'agent')
  return {
    report: dispatchReport(chat, {
      id: HUB_JOB_SPACE,
      status: turn ? 'running' : 'idle',
      attention: [],
      agents: turn ? [{ name: conversation.title, step: '', conversationId: chatId }] : [],
      devServers: []
    }),
    costUsd: getConversationCostUsd(SCRATCH_PROJECT_KEY, chatId),
    lastReply: lastAgent?.content ?? null
  }
}

/** The live spaces' chats stopped on a prompt: the brief's Needs you (U35). Squad asks come from the host. */
function liveAttention(): BriefAttention[] {
  return listLiveSpaces().flatMap((s) =>
    (spaceStatusReport(s.id)?.attention ?? [])
      .filter((a) => a.kind !== 'squad')
      .map((a) => ({ spaceId: s.id, label: a.label, context: a.context, createdAt: a.createdAt }))
  )
}

function readJobChat(chatId: string): JobChatState | null {
  const chat = getHubChatsBackend()?.read(chatId)
  if (!chat) return readHubJobChat(chatId)
  const pmRoot = chat.spaceId ? getSpacePmRoot(chat.spaceId) : null
  const lastAgent = [...chat.messages].reverse().find((m) => m.role === 'agent')
  return {
    report: dispatchReport(chat, chat.spaceId ? spaceStatusReport(chat.spaceId) : null),
    costUsd: pmRoot ? getConversationCostUsd(pmRoot, chatId) : 0,
    lastReply: lastAgent?.content ?? null
  }
}

/** The job's own checkout when it is still on disk, else its space's folder. */
function jobCheckout(job: Job): string {
  if (job.worktree && fs.existsSync(job.worktree)) return job.worktree
  return mainCheckout(job)
}

/**
 * The repo's main checkout. A branch delete runs there: the worktree's own
 * pre-push hook refuses deletes, and this one is yours.
 */
function mainCheckout(job: Job): string {
  const wt = squadWorktreeOf(job.worktree ?? undefined)
  if (wt && path.basename(wt.commonDir) === '.git') return path.dirname(wt.commonDir)
  const entry = getSpaceEntry(job.spaceId)
  const root = entry ? spacePmRoot(entry) : null
  if (!root) throw new Error("The job's space can't be found, so there is nowhere to run this.")
  return root
}

function jobPmRoot(job: Job): string {
  const entry = getSpaceEntry(job.spaceId)
  const root = entry ? spacePmRoot(entry) : null
  if (!root) throw new Error("The job's space can't be found.")
  return root
}

function git(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: 60_000, windowsHide: true }, (err, _out, stderr) => {
      if (!err) return resolve()
      const line =
        String(stderr)
          .split('\n')
          .find((l) => l.trim()) ?? err.message
      reject(new Error(`git ${args[0]} failed: ${line.trim()}`))
    })
  })
}

/** Where a job's PR stands, from `gh pr view` (R27). Throws when gh can't say. */
async function readPrState(job: Job): Promise<JobPrState | null> {
  if (!job.prUrl) return null
  const out = await runGh(
    ['pr', 'view', job.prUrl, '--json', 'state', '--jq', '.state'],
    jobCheckout(job)
  )
  const state = out.trim().toUpperCase()
  if (state === 'MERGED') return 'merged'
  if (state === 'CLOSED') return 'closed'
  return state === 'OPEN' ? 'open' : null
}

/** What Send and Delete run, as you, from the host (§6.2). */
const askActions: SquadAskActions = {
  async post(job, target, draft) {
    const cmd = postCommand(target, draft)
    if (!cmd) throw new Error("Kleron can't send there: copy the draft and send it yourself.")
    await runGh(cmd.argv, jobCheckout(job), cmd.stdin)
  },
  async remove(job, target) {
    switch (target.kind) {
      case 'branch':
        await git(['push', 'origin', '--delete', target.name], mainCheckout(job))
        return
      case 'card': {
        const archive = settingsService.get('archive.kanban')
        if (!kanbanServiceFor(jobPmRoot(job)).deleteCard(target.id, { archive })) {
          throw new Error(`No card ${target.id} on the board.`)
        }
        return
      }
      case 'doc': {
        const root = jobPmRoot(job)
        const archive = settingsService.get('archive.wiki')
        if (!new WikiService(() => root).delete(target.name, { archive })) {
          throw new Error(`No wiki doc named ${target.name}.`)
        }
        return
      }
      case 'file': {
        const abs = path.resolve(target.path)
        if (abs === path.parse(abs).root || abs === os.homedir()) {
          throw new Error(`Kleron won't delete ${abs}. Do it yourself if you mean it.`)
        }
        if (!fs.existsSync(abs)) throw new Error(`${abs} is already gone.`)
        fs.rmSync(abs, { recursive: true })
        return
      }
    }
  }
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
  const changed = (): void => broadcast(SQUAD_CHANGED_CHANNEL)
  const reconcileSoon = (): void => {
    changed()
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
    // Needs you's own answers: the same calls as squad:act-ask, answer-route and stuck-to-todo.
    answer: {
      act: (askId, action) => host.actOnAsk(askId, action),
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
    space: getSpaceEntry,
    familiarsSkip,
    card: readCard,
    memory: squadMemory(),
    fileCard: (spaceId, input) => {
      const card = fileBoardCard(spaceId, input)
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
    land: (job) => landOnBase(job.worktree, job.branch, job.base),
    usage: getProviderUsageService(),
    act: askActions,
    prState: readPrState,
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
    caps: () => ({
      maxDomains: settingsService.get('familiar.squad.maxDomains'),
      routingConfidence: settingsService.get('familiar.squad.routingConfidence')
    }),
    board: readBoard,
    moveCard: moveBoardCard,
    verifies: (spaceId) => verifyFlow.verifies(spaceRootOf(spaceId)),
    claimCard: claimBoardCard,
    decide: (req) => getDecisionService().decide(req),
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
      if (rosterReady && running?.routing === routing) routing.sweep(ids)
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
  setSquadSpendCheck((worktree) => host.canSpend(worktree))
  // Read live, so an edit to `code:` applies to the next session (R35).
  setSquadReadOnlyCheck(
    (familiar) => roster.squad.familiars.find((f) => f.id === familiar)?.code === false
  )
  // Verify (WS43-9): a finished job's card runs its checks in the job's worktree; a fail re-briefs it.
  verifyFlow.setSquad({
    jobFor: (pmRoot, cardId) => {
      const job = store
        .listJobs(['in-review', 'done'])
        .filter((j) => j.cardId === cardId && spaceRootOf(j.spaceId) === pmRoot)
        .pop()
      return job ? { jobId: job.id, dir: jobCheckout(job) } : null
    },
    failed: (jobId, digest) => host.verifyFailed(jobId, digest)
  })
  return {
    roster,
    host,
    routing,
    threads,
    schedules,
    chatHub,
    chatApp,
    close: () => {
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
}

/** The roster the squad list reads while the squad is off (U7, U10). Never watched. */
let memoryStore: SquadMemory | null = null

/**
 * The squad's memory, one instance for the host and Settings (U27). Every write
 * tells the windows on `squad:changed`, whoever made it, so the list follows.
 */
function squadMemory(): SquadMemory {
  memoryStore ??= new SquadMemory(path.join(familiarsDir(), 'memory'), Date.now, () =>
    broadcast(SQUAD_CHANGED_CHANNEL)
  )
  return memoryStore
}

let coldRoster: SquadRoster | null = null

/** The running squad's roster, or the folder read fresh while the squad is off. */
async function listRoster(): Promise<SquadRoster> {
  if (running) {
    // Right after a switch-on, the running roster may not have loaded yet.
    if (!running.roster.squad.familiars.length) await running.roster.reload()
    return running.roster
  }
  coldRoster ??= new SquadRoster(familiarsDir())
  await coldRoster.prepare()
  return coldRoster
}

/** How many more Familiars may switch on before the domain cap (R7), not counting `except`. */
function roomUnderCap(roster: SquadRoster, except?: FamiliarId): number {
  const on = roster.squad.familiars.filter((f) => f.on && f.id !== except).length
  return settingsService.get('familiar.squad.maxDomains') - on
}

/**
 * Run a squad list write and answer with the list after it. The running
 * roster tells the windows itself, as it does on a hand edit; a cold one can't.
 */
async function listWrite(write: (roster: SquadRoster) => Promise<unknown>): Promise<SquadList> {
  const roster = await listRoster()
  await write(roster)
  if (!running) broadcast(SQUAD_CHANGED_CHANNEL)
  return roster.list()
}

/** What a new Familiar's draft must fit around (R11). */
function draftContext(roster: SquadRoster): DraftContext {
  return {
    familiars: roster.squad.familiars,
    reserved: BUILT_IN_FAMILIARS.map((b) => b.id)
  }
}

const DRAFT_OWNER = `${DETACHED_TASK_OWNER_PREFIX}squad-draft`
const DRAFT_TIMEOUT_SECONDS = 180

/**
 * Draft a domain file from your sentence (R11, U19): one tool-less `writing`
 * completion under the default routing profile, checked as the roster loads it.
 */
async function draftFamiliar(sentence: string): Promise<FamiliarDraftCheck> {
  if (!sentence.trim()) throw new Error('Describe the domain in a sentence first.')
  const roster = await listRoster()
  const scratch = path.join(app.getPath('userData'), 'familiar', 'squad-scratch')
  fs.mkdirSync(scratch, { recursive: true })
  const done = await hostCompletion({
    owner: DRAFT_OWNER,
    prompt: draftPrompt(sentence, draftContext(roster)),
    cwd: scratch,
    hints: { taskClass: 'writing' },
    timeoutSeconds: DRAFT_TIMEOUT_SECONDS
  })
  if (!done) {
    throw new Error(
      'No model could draft it. Check Smart Routing has a model for writing, or try again.'
    )
  }
  return checkDraft(fileFromReply(done.text), draftContext(roster))
}

/** The squad list (U7, U9) and the first-run card (U10): they work whether or not the squad is on. */
function installListIpc(): void {
  handleIpc('squad:list', async (): Promise<SquadList> => (await listRoster()).list())
  handleIpc('squad:set-on', (_e, input: { familiar: FamiliarId; on: boolean }) =>
    listWrite(async (roster) => {
      if (input.on && roomUnderCap(roster, input.familiar) <= 0) {
        const cap = settingsService.get('familiar.squad.maxDomains')
        throw new Error(`The squad is at its cap of ${cap} switched on. ${DOMAIN_CAP_HINT}.`)
      }
      await roster.setOn(input.familiar, input.on)
    })
  )
  handleIpc(
    'squad:set-trigger',
    (_e, input: { familiar: FamiliarId; trigger: SquadEventTrigger; held: boolean }) =>
      listWrite((roster) => roster.setEventTrigger(input.familiar, input.trigger, input.held))
  )
  handleIpc('squad:set-look', (_e, input: { familiar: FamiliarId; avatar: SquadAvatar }) =>
    listWrite((roster) => roster.setAvatar(input.familiar, input.avatar))
  )
  handleIpc('squad:reset-built-in', (_e, input: { familiar: FamiliarId }) =>
    listWrite((roster) => roster.resetBuiltIn(input.familiar))
  )
  handleIpc('squad:remove', (_e, input: { familiar: FamiliarId }) =>
    listWrite(async (roster) => {
      const open = running?.host
        .jobsOf(input.familiar)
        .find((j) => OPEN_JOB_STATES.includes(j.state))
      if (open) throw new Error(`It has a job open (${open.title}). Stop the job first.`)
      await roster.remove(input.familiar)
    })
  )
  // Each comes back on as shipped while there's room under the cap, else off.
  handleIpc('squad:restore-built-ins', () =>
    listWrite(async (roster) => {
      for (const id of roster.squad.removedBuiltIns) {
        await roster.restoreBuiltIn(id, roomUnderCap(roster) > 0)
      }
    })
  )
  // New Familiar from a sentence (R11, U19): draft, check your edits, add.
  handleIpc('squad:draft-familiar', (_e, sentence: string) => draftFamiliar(sentence))
  handleIpc('squad:check-familiar', async (_e, file: string): Promise<FamiliarDraftCheck> =>
    checkDraft(file, draftContext(await listRoster()))
  )
  // On while there's room under the cap (R7), else off.
  handleIpc('squad:add-familiar', (_e, file: string) =>
    listWrite(async (roster) => {
      const check = checkDraft(file, draftContext(roster))
      if (!check.ok) throw new Error(`It won't load: ${check.error}.`)
      const on = roomUnderCap(roster) > 0
      await roster.add(check.familiar.id, withOn(file, on))
    })
  )
  // Outside every repo (R21): the editor opens it through the app root installSquad allows.
  handleIpc('squad:domain-file', async (_e, familiar: FamiliarId): Promise<string> =>
    (await listRoster()).fileFor(familiar)
  )
  // Settings → Squad's Memory section (U27): every entry with its file, and your delete.
  handleIpc('squad:memory', async (): Promise<SquadMemoryItem[]> => {
    const memory = squadMemory()
    return (await memory.list()).map((e) => ({ ...e, file: memory.fileFor(e) }))
  })
  handleIpc(
    'squad:forget-memory',
    (_e, input: { id: string; scope: SquadMemoryScope }): Promise<void> =>
      squadMemory().forget(input)
  )
}

/** Follow `familiar.enabled` from now on (call once, after settings load). */
/**
 * The old Familiar's brief schedule becomes Cid's morning pass (spec-familiar-squad
 * §10.1). Runs once, on the launch that migrated settings.json; a Cid file you've
 * already reworded keeps its own schedule. Called once the roster has loaded:
 * the running one's first load, or the cold one while the squad is off.
 */
async function carryBriefSchedule(from: SquadRoster | Promise<SquadRoster>): Promise<void> {
  const schedule = settingsService.takeLegacyBriefSchedule()
  if (!schedule) return
  try {
    const roster = await from
    if (!roster.squad.familiars.some((f) => f.id === 'cid')) return
    await roster.setSectionSchedule('cid', CID_BRIEF_SECTION, schedule)
  } catch (err) {
    console.warn("[squad] couldn't move the brief's schedule into cid.md:", err)
  }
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
    (_e, input: { spaceId: string; cardIds: string[]; familiar: FamiliarId }) => {
      const routing = running?.routing
      if (!routing) throw new Error('The squad is off: turn on Familiar first.')
      routing.assign(input.spaceId, input.cardIds, input.familiar)
    }
  )
  handleIpc('squad:answer-route', (_e, input: { askId: string; familiar: FamiliarId }) => {
    const routing = running?.routing
    if (!routing) throw new Error('The squad is off: turn on Familiar first.')
    routing.answer(input.askId, input.familiar)
  })
  // Needs you's answers (R23, U2): Send, Delete, Allow once, Keep, Dismiss; and a stuck
  // job's ways out (U17): Give a hint and retry, Move to To Do.
  handleIpc('squad:act-ask', (_e, input: { id: string; action: AskAction; draft?: string }) => {
    const host = running?.host
    if (!host) throw new Error('The squad is off: turn on Familiar first.')
    return host.actOnAsk(input.id, input.action, input.draft)
  })
  handleIpc('squad:retry-job', (_e, input: { jobId: string; hint: string }) => {
    const host = running?.host
    if (!host) throw new Error('The squad is off: turn on Familiar first.')
    host.retryJob(input.jobId, input.hint)
  })
  handleIpc('squad:stuck-to-todo', (_e, input: { jobId: string }) => {
    const routing = running?.routing
    if (!routing) throw new Error('The squad is off: turn on Familiar first.')
    routing.moveStuckToTodo(input.jobId)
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
  // Each Familiar's Hub thread (R25), !name and routed messages (R12).
  installThreadIpc(() => running)
  handleIpc('squad:avatar-renders', (_e, renders: { familiar: FamiliarId; png: string }[]) =>
    setAvatarRenders(Array.isArray(renders) ? renders : [])
  )
  installListIpc()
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
