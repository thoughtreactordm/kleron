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
import { delegateJobService, resolveDelegateModel, routeFamiliarRun } from '../services/delegate'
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
  type FamiliarSettings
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
import { sendTestPush, type PushConfig } from './push'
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

const readSettings = (): FamiliarSettings => ({
  'familiar.enabled': settingsService.get('familiar.enabled'),
  'familiar.name': settingsService.get('familiar.name'),
  'familiar.role': settingsService.get('familiar.role'),
  'familiar.maxConcurrentRuns': settingsService.get('familiar.maxConcurrentRuns'),
  'familiar.defaultDailyCapUsd': settingsService.get('familiar.defaultDailyCapUsd'),
  'familiar.runTimeoutMinutes': settingsService.get('familiar.runTimeoutMinutes'),
  'familiar.approvalExpiryHours': settingsService.get('familiar.approvalExpiryHours'),
  'familiar.maxApprovalResumes': settingsService.get('familiar.maxApprovalResumes'),
  'familiar.chain.checkTimeoutMinutes': settingsService.get('familiar.chain.checkTimeoutMinutes'),
  'familiar.chain.retries': settingsService.get('familiar.chain.retries'),
  'familiar.chain.maxCoordinatorTurns': settingsService.get('familiar.chain.maxCoordinatorTurns'),
  'familiar.desktopNotifications': settingsService.get('familiar.desktopNotifications'),
  'familiar.keepAwake': settingsService.get('familiar.keepAwake'),
  'familiar.brief.enabled': settingsService.get('familiar.brief.enabled'),
  'familiar.brief.time': settingsService.get('familiar.brief.time'),
  'familiar.brief.weekdays': settingsService.get('familiar.brief.weekdays'),
  'familiar.catalogRefresh.enabled': settingsService.get('familiar.catalogRefresh.enabled'),
  'familiar.linkPreviews.enabled': settingsService.get('familiar.linkPreviews.enabled'),
  'familiar.summary.hostFallback': settingsService.get('familiar.summary.hostFallback'),
  'familiar.summary.quietMinutes': settingsService.get('familiar.summary.quietMinutes'),
  'familiar.filing.timeoutMs': settingsService.get('familiar.filing.timeoutMs'),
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
  const resolved = await resolveDelegateModel({
    prompt,
    hints: { taskClass: hints.taskClass, maxTier: 'cheap' }
  }).catch((err) => {
    console.warn('[familiar] no model for a host summary:', err)
    return null
  })
  if (!resolved) return null
  const scratch = path.join(familiarDir(), 'scratch')
  fs.mkdirSync(scratch, { recursive: true })
  const jobId = delegateJobService.start({
    conversationId: BRIEF_SUMMARY_OWNER,
    emit: () => {},
    model: resolved.id,
    prompt,
    timeoutSeconds: BRIEF_SUMMARY_TIMEOUT_SECONDS,
    cwd: scratch,
    toolless: true,
    source: resolved.source,
    ...(resolved.route && { route: resolved.route }),
    ...(resolved.escalation && { escalation: resolved.escalation })
  })
  // Past the job's own wall clock, so an escalation has time to finish.
  const result = await delegateJobService.await(
    BRIEF_SUMMARY_OWNER,
    jobId,
    BRIEF_SUMMARY_TIMEOUT_SECONDS * 2 + 30
  )
  if (!result?.success || !result.text.trim()) {
    if (result?.error) console.warn('[familiar] a host summary failed:', result.error)
    return null
  }
  return { text: result.text, model: result.model, costUsd: result.costUsd ?? null }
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

/** The push relay's settings and secrets, read per push so an edit applies at once. */
function readPushConfig(): PushConfig {
  const secrets = getSecretsService()
  return {
    enabled: settingsService.get('familiar.push.enabled'),
    server: secrets.get('familiar.push.server'),
    topic: secrets.get('familiar.push.topic'),
    token: secrets.get('familiar.push.token'),
    events: {
      approval: settingsService.get('familiar.push.approval'),
      parked: settingsService.get('familiar.push.parked'),
      finished: settingsService.get('familiar.push.finished'),
      brief: settingsService.get('familiar.push.brief')
    }
  }
}

/** The chat app's settings, read per call so an edit applies at once. */
function readConnectorConfig(): ConnectorConfig {
  return {
    enabled: settingsService.get('familiar.connector.enabled'),
    provider: settingsService.get('familiar.connector.provider'),
    detail: settingsService.get('familiar.connector.detail'),
    allowApprove: settingsService.get('familiar.connector.allowApprove'),
    events: {
      approval: settingsService.get('familiar.connector.approval'),
      parked: settingsService.get('familiar.connector.parked'),
      finished: settingsService.get('familiar.connector.finished'),
      brief: settingsService.get('familiar.connector.brief')
    }
  }
}

const notifier = createFamiliarNotifier({
  enabled: () => readSettings()['familiar.desktopNotifications'],
  push: readPushConfig,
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

/** Settings → Familiar → Send test: one push with the saved server and topic. */
export function familiarPushTest(): Promise<void> {
  return sendTestPush(readPushConfig(), settingsService.get('familiar.name').trim() || 'Familiar')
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

let unsubscribe: (() => void) | null = null

/** Follow `familiar.enabled` from now on (call once, after settings load). */
export function installFamiliarHost(): void {
  if (unsubscribe) return
  unsubscribe = settingsService.onChange(() => controller.apply())
  controller.apply()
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

/** Stop following settings and dispose the host (call on app quit). */
export function disposeFamiliarHost(): void {
  unsubscribe?.()
  unsubscribe = null
  controller.stop(parkOnQuit ? 'pause-quit' : 'quit')
  notifier.dispose()
}
