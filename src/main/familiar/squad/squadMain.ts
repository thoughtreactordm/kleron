// familiar/squad/squadMain.ts — runs the squad while `familiar.enabled`, the
// squad's master switch (spec-familiar-squad §10.1): the SquadRoster on
// `~/.kleron/familiars/` (R21), and the SquadHost on `userData/familiar/squad.db`.
// Turning Familiar on for the first time is when Vivi and Cid appear.

import { app, ipcMain } from 'electron'
import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { createRequire } from 'module'
import type Database from 'better-sqlite3'
import type { Job } from '../../../shared/familiar/squad'
import { settingsService } from '../../services/SettingsService'
import { applyMigrations } from '../../services/migrations/MigrationRunner'
import { agentSessionService } from '../../services/AgentSessionService'
import { kanbanServiceFor } from '../../services/KanbanService'
import { WikiService } from '../../services/WikiService'
import { getConversationCostUsd } from '../../services/ChatDatabase'
import { getSpacePmRoot } from '../../services/projectState'
import { getProviderUsageService } from '../../services/usage/providerUsageHost'
import { getSpaceEntry } from '../../ipc/spaceHandlers'
import { dispatchReport, getHubChatsBackend } from '../../kleron-tools/hub'
import { setSquadAsksBackend } from '../../kleron-tools/squad'
import { resolveHubSpace, spacePmRoot, spaceStatusReport } from '../../kleron-tools/spaces'
import { runGh } from '../github'
import type { FamiliarDb } from '../store'
import { postCommand } from './squadAsks'
import {
  SquadHost,
  type AskAction,
  type JobChatState,
  type SquadAskActions,
  type SquadCard
} from './SquadHost'
import { SquadRoster } from './SquadRoster'
import { SquadStore } from './SquadStore'
import { familiarsDir, setSquadSpendCheck } from './squadGate'
import { squadWorktreeOf } from './squadHooks'

const nodeRequire = createRequire(__filename)

const squadSql = import.meta.glob('./sql/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

interface Running {
  roster: SquadRoster
  host: SquadHost
  close(): void
}

let running: Running | null = null
let unsubscribe: (() => void) | null = null

function openSquadDb(): Database.Database {
  const file = path.join(app.getPath('userData'), 'familiar', 'squad.db')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const BetterSqlite3 = nodeRequire('better-sqlite3') as typeof import('better-sqlite3')
  const db: Database.Database = new BetterSqlite3(file)
  try {
    db.pragma('journal_mode = WAL')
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
  return {
    id: card.taskId,
    ...(card.workstreamId ? { ref: card.workstreamId } : {}),
    title: card.title,
    body: card.body
  }
}

function readJobChat(chatId: string): JobChatState | null {
  const chat = getHubChatsBackend()?.read(chatId)
  if (!chat) return null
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
  roster.start().catch((err) => console.warn('[squad] the roster failed to start:', err))
  const db = openSquadDb()
  const host = new SquadHost({
    store: new SquadStore(db as unknown as FamiliarDb),
    squad: () => roster.squad,
    caps: () => ({
      maxDomains: settingsService.get('familiar.squad.maxDomains'),
      maxConcurrent: settingsService.get('familiar.squad.maxConcurrent'),
      allowanceUsdPerWeek: settingsService.get('familiar.squad.allowanceUsdPerWeek'),
      quotaReserve: settingsService.get('familiar.squad.quotaReserve'),
      maxTries: settingsService.get('familiar.squad.maxTries')
    }),
    space: getSpaceEntry,
    card: readCard,
    dispatch: (input) => {
      const backend = getHubChatsBackend()
      return backend
        ? backend.dispatch(input)
        : Promise.resolve({ ok: false as const, error: 'The Kleron window is not ready.' })
    },
    readChat: readJobChat,
    stopChat: (chatId) => agentSessionService.interrupt(chatId),
    usage: getProviderUsageService(),
    act: askActions
  })
  host.start()
  setSquadAsksBackend(host)
  setSquadSpendCheck((worktree) => host.canSpend(worktree))
  return {
    roster,
    host,
    close: () => {
      setSquadAsksBackend(null)
      setSquadSpendCheck(null)
      roster.stop()
      db.close()
    }
  }
}

function stopSquad(reason: 'quit' | 'off'): void {
  if (!running) return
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
}

/** Follow `familiar.enabled` from now on (call once, after settings load). */
export function installSquad(): void {
  if (unsubscribe) return
  unsubscribe = settingsService.onChange(apply)
  apply()
  // A test seam for starting a job by hand until the triggers land (WS37-2).
  if (!app.isPackaged) {
    ipcMain.handle(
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
    // Test seams for the asks until Needs you shows them (WS37-11).
    ipcMain.handle('squad:dev-asks', () => running?.host.asks() ?? [])
    ipcMain.handle('squad:dev-act-ask', (_e, input: { id: string; action: AskAction }) => {
      const host = running?.host
      if (!host) throw new Error('The squad is off: turn on Familiar first.')
      return host.actOnAsk(input.id, input.action)
    })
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

/** Park running jobs and stop (call on app quit). They resume on the next launch. */
export function disposeSquad(): void {
  unsubscribe?.()
  unsubscribe = null
  stopSquad('quit')
}
