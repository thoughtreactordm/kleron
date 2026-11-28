// familiar/familiarHostMain.ts — electron-bound: opens the Familiar store at
// userData/familiar/familiar.db (migrations under ./sql/, as routeLogDb.ts
// does) and switches the FamiliarHost with `familiar.enabled`.

import { app, powerMonitor } from 'electron'
import { createRequire } from 'module'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type Database from 'better-sqlite3'
import { holdAwake } from '../platform'
import { applyMigrations } from '../services/migrations/MigrationRunner'
import { getExecutorRegistry } from '../services/executors/registryHost'
import { hostCompletion, routeFamiliarRun } from '../services/delegate'
import { getProviderUsageService } from '../services/usage/providerUsageHost'
import { getDecisionService } from '../services/decision'
import { getSecretsService } from '../services/secretsHost'
import { settingsService } from '../services/SettingsService'
import { broadcast, onBroadcast } from '../services/windowBroadcast'
import { kanbanServiceFor } from '../services/KanbanService'
import { KanbanWatcher } from '../services/KanbanWatcher'
import { workstreamService } from '../services/WorkstreamService'
import { isClaimedByOther } from '../services/ProjectClaimRegistry'
import { getActiveRepoPath, getPmRoot } from '../services/projectState'
import {
  bindTaskWorktree,
  handleWorktreeDiscarded,
  handleWorktreeMerged,
  listTaskBindings,
  unbindTaskWorktree
} from '../services/TaskWorktreeService'
import type { FamiliarStatus } from '../../shared/familiar/types'
import { DETACHED_TASK_OWNER_PREFIX } from '../../shared/streamEvents'
import type { BriefSummary, SummaryHints } from './brief'
import { runChecks } from './chainChecks'
import { modelUsage, readCatalogs } from './catalogRefresh/readCatalogs'
import {
  FamiliarHost,
  FamiliarHostController,
  type FamiliarPower,
  type FamiliarSettings,
  type RetiredFamiliarSettings
} from './FamiliarHost'
import {
  failedRunLog,
  findPullRequest,
  ghAuthStatus,
  ghViewer,
  listInboundItems,
  listReleases,
  listWorkflowRuns
} from './github'
import { DiscordConnector } from './connectors/discord'
import { discordPairing } from './connectors/pairing'
import type { ConnectorConfig, ConnectorProvider } from './connectors/types'
import type { SecretSettingKey } from '../../shared/settings/secrets'
import { createFamiliarNotifier } from './notifier'
import { FamiliarStore } from './store'
import { listProjectTags, readTagLog } from './tags'
import { createFamiliarGit } from './worktree'

const nodeRequire = createRequire(__filename)

const familiarSqlModules = import.meta.glob('./sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

const familiarDir = (): string => path.join(app.getPath('userData'), 'familiar')

/** The personal access's folder (spec-familiar §3): a supervisor turn on it runs here. */
function personalDir(): string {
  const dir = path.join(familiarDir(), 'personal')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function openFamiliarStore(): { store: FamiliarStore; close(): void } {
  const file = path.join(familiarDir(), 'familiar.db')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db: Database.Database = new BetterSqlite3(file)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    applyMigrations(db, familiarSqlModules)
  } catch (err) {
    db.close()
    throw err
  }
  return { store: new FamiliarStore(db), close: () => db.close() }
}

/** The retired settings' last defaults (see `RetiredFamiliarSettings`). */
const RETIRED_SETTINGS: RetiredFamiliarSettings = {
  'familiar.name': '',
  'familiar.role': '',
  'familiar.maxConcurrentRuns': 2,
  'familiar.defaultDailyCapUsd': 1,
  'familiar.runTimeoutMinutes': 10,
  'familiar.approvalExpiryHours': 48,
  'familiar.maxApprovalResumes': 3,
  'familiar.chain.checkTimeoutMinutes': 15,
  'familiar.chain.retries': 1,
  'familiar.chain.maxCoordinatorTurns': 3,
  'familiar.brief.enabled': true,
  'familiar.brief.time': '08:00',
  'familiar.brief.weekdays': ['mon', 'tue', 'wed', 'thu', 'fri'],
  'familiar.summary.hostFallback': true,
  'familiar.summary.quietMinutes': 15,
  'familiar.filing.timeoutMs': 8000
}

const readSettings = (): FamiliarSettings => ({
  ...RETIRED_SETTINGS,
  'familiar.enabled': settingsService.get('familiar.enabled'),
  'familiar.keepAwake': settingsService.get('familiar.keepAwake'),
  'familiar.catalogRefresh.enabled': settingsService.get('familiar.catalogRefresh.enabled'),
  'familiar.linkPreviews.enabled': settingsService.get('familiar.linkPreviews.enabled'),
  'familiar.events.dailyCap': settingsService.get('familiar.events.dailyCap')
})

/** The delegate jobs the host's summaries run under: no chat owns them. */
const BRIEF_SUMMARY_OWNER = `${DETACHED_TASK_OWNER_PREFIX}familiar-brief`

const BRIEF_SUMMARY_TIMEOUT_SECONDS = 120

/**
 * The host's summaries (§5.10): the brief's line, and a run's fallback card or
 * an approval's why (S6). One tool-less delegate job, routed by its task class
 * and capped at the cheap tier. It runs in an empty scratch folder, so a CLI
 * brand that keeps file tools has nothing to read or write. Null when no model
 * is set up or the job fails.
 */
async function summarize(
  prompt: string,
  hints: SummaryHints = { taskClass: 'writing' }
): Promise<BriefSummary | null> {
  const scratch = path.join(familiarDir(), 'scratch')
  fs.mkdirSync(scratch, { recursive: true })
  return hostCompletion({
    owner: BRIEF_SUMMARY_OWNER,
    prompt,
    cwd: scratch,
    hints: { taskClass: hints.taskClass, maxTier: 'cheap' },
    timeoutSeconds: BRIEF_SUMMARY_TIMEOUT_SECONDS
  })
}

const power: FamiliarPower = {
  onBattery: () => powerMonitor.isOnBatteryPower(),
  holdAwake,
  // `unlock-screen` is macOS and Windows only; `resume` is the cross-platform signal (§14.3).
  onWake: (listener) => {
    powerMonitor.on('resume', listener)
    powerMonitor.on('unlock-screen', listener)
    return () => {
      powerMonitor.off('resume', listener)
      powerMonitor.off('unlock-screen', listener)
    }
  }
}

/** The chat app's settings, read per call so an edit applies at once. */
function readConnectorConfig(): ConnectorConfig {
  return {
    enabled: settingsService.get('familiar.connector.enabled'),
    provider: settingsService.get('familiar.connector.provider'),
    detail: 'summaries',
    allowApprove: settingsService.get('familiar.connector.answerAsks'),
    events: {
      approval: settingsService.get('familiar.notify.needsYou'),
      parked: settingsService.get('familiar.notify.stuck'),
      finished: settingsService.get('familiar.notify.done'),
      brief: settingsService.get('familiar.notify.brief')
    }
  }
}

const notifier = createFamiliarNotifier({
  connector: () => controller.host?.connectors ?? null
})

/** The chat app's token secrets, by provider. */
const CONNECTOR_TOKENS: Partial<Record<SecretSettingKey, ConnectorProvider>> = {
  'familiar.connector.discord.token': 'discord',
  'familiar.connector.telegram.token': 'telegram'
}

/** A secret was saved or cleared: a chat app token unpairs and reconnects (spec-familiar-connectors §3.5). */
export function familiarSecretChanged(key: SecretSettingKey): void {
  const provider = CONNECTOR_TOKENS[key]
  if (provider) void controller.host?.connectors?.tokenChanged(provider)
}

const controller = new FamiliarHostController(
  () =>
    new FamiliarHost({
      executors: getExecutorRegistry(),
      usage: getProviderUsageService(),
      secrets: getSecretsService(),
      git: createFamiliarGit(),
      bindings: {
        get: (projectRoot, taskId) =>
          listTaskBindings(projectRoot).find((b) => b.taskId === taskId) ?? null,
        list: listTaskBindings,
        bind: (projectRoot, input) => void bindTaskWorktree(projectRoot, input),
        unbind: unbindTaskWorktree,
        merged: handleWorktreeMerged,
        discarded: (projectRoot, branch) => handleWorktreeDiscarded(projectRoot, branch)
      },
      readCard: (projectRoot, taskId) => kanbanServiceFor(projectRoot).getCard(taskId),
      readBoard: (projectRoot) => kanbanServiceFor(projectRoot).getBoard(),
      readWorkstream: (projectRoot, tag) =>
        workstreamService.forRoot(projectRoot).getWorkstream(tag),
      board: {
        create: (projectRoot, card) => {
          const kanban = kanbanServiceFor(projectRoot)
          if (!kanban.isInitialized()) throw new Error(`${projectRoot} has no board yet`)
          return kanban.createCard(card).taskId
        },
        isOpen: (projectRoot, taskId) => {
          const card = kanbanServiceFor(projectRoot).getCard(taskId)
          return !!card && card.status !== 'done'
        },
        update: (projectRoot, taskId, patch) =>
          void kanbanServiceFor(projectRoot).updateCard(taskId, patch)
      },
      isClaimedByOther,
      onBroadcast,
      broadcast,
      openStore: openFamiliarStore,
      auditFile: path.join(familiarDir(), 'audit.jsonl'),
      personalRoot: personalDir(),
      activeRepos: () =>
        [getActiveRepoPath(), getPmRoot()].filter(
          (p, i, all): p is string => !!p && all.indexOf(p) === i
        ),
      mediaDir: path.join(familiarDir(), 'media'),
      // Named for this app's data folder: the engine sweeps the root, so dev and a packaged build each need their own.
      scratchRoot: path.join(
        os.tmpdir(),
        `kleron-familiar-${path.basename(app.getPath('userData')).toLowerCase()}`
      ),
      ghAuthStatus,
      route: routeFamiliarRun,
      decide: (req) => getDecisionService().decide(req),
      runChecks,
      // A gh error throws, so landing waits and asks again rather than reading "no PR".
      findPullRequest: async (root, branch) => {
        const found = await findPullRequest(root, branch)
        if (found.error) throw new Error(found.error)
        return found.pr
      },
      ci: { listRuns: listWorkflowRuns, failedLog: failedRunLog },
      ghInbound: { listItems: listInboundItems, viewer: ghViewer },
      release: { listTags: listProjectTags, listReleases, readTagLog },
      watchBoard: (projectRoot, changed) => {
        const watcher = new KanbanWatcher({ broadcast: false })
        const off = watcher.onChanged(changed)
        watcher.start(projectRoot)
        return () => {
          off()
          watcher.stop()
        }
      },
      alert: (notice) => notifier.alert(notice),
      settings: readSettings,
      power,
      summarize,
      catalog: { read: () => readCatalogs(), usage: modelUsage },
      // Inbound dispatch lands in WS32-6; Telegram in WS32-9.
      connector: {
        settings: readConnectorConfig,
        platform: (provider) =>
          provider === 'discord'
            ? discordPairing(getSecretsService().get('familiar.connector.discord.token'))
            : null,
        createAdapter: (provider, ctx) =>
          provider === 'discord'
            ? new DiscordConnector({
                token: getSecretsService().get('familiar.connector.discord.token'),
                ctx
              })
            : null
      }
    }),
  readSettings,
  broadcast
)

/** What the old engine kept in userData/familiar, next to the squad's own squad.db. */
const RETIRED_FAMILIAR_DATA = [
  'familiar.db',
  'familiar.db-wal',
  'familiar.db-shm',
  'audit.jsonl',
  'personal',
  'scratch',
  'media'
]

/**
 * The squad replaced this engine (WS37-15): `familiar.enabled` starts the squad
 * now, and this host never starts. Its data is dropped, not migrated (U11).
 * The code goes at parity (P3); until then the IPC reads below answer empty.
 */
export function dropRetiredFamiliarData(): void {
  for (const name of RETIRED_FAMILIAR_DATA) {
    try {
      fs.rmSync(path.join(familiarDir(), name), { recursive: true, force: true })
    } catch (err) {
      console.warn(`[familiar] couldn't remove the old Familiar's ${name}:`, err)
    }
  }
}

/** The running host, or null while Familiar is off. */
export function getFamiliarHost(): FamiliarHost | null {
  return controller.host
}

export function familiarStatus(): FamiliarStatus {
  return controller.status()
}

let parkOnQuit = false

/** The quit prompt's "Pause and quit": park running runs when the app quits (§5.9). */
export function parkRunsOnQuit(on: boolean): void {
  parkOnQuit = on
}

/** Dispose the host and the notifier (call on app quit). */
export function disposeFamiliarHost(): void {
  controller.stop(parkOnQuit ? 'pause-quit' : 'quit')
  notifier.dispose()
}
