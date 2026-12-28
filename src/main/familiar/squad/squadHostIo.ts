// What the squad's host and routing read and write in the app: space boards, job chats, a job's
// checkout and its GitHub PR.
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import { execFile } from '../../platform/process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { HUB_JOB_SPACE, type Job } from '../../../shared/familiar/squad'
import { AGENT_TODO_STATUS, type KanbanCard } from '../../../shared/kanban'
import { settingsService } from '../../services/SettingsService'
import { agentSessionService } from '../../services/AgentSessionService'
import { kanbanServiceFor } from '../../services/KanbanService'
import { workstreamService } from '../../services/WorkstreamService'
import { WikiService } from '../../services/WikiService'
import {
  getConversation,
  getConversationCostUsd,
  getMessagesByConversation
} from '../../services/ChatDatabase'
import { SCRATCH_PROJECT_KEY } from '../../services/chatDbRouting'
import { getSpacePmRoot, listLiveSpaces } from '../../services/projectState'
import { getSpaceEntry } from '../../ipc/spaceHandlers'
import { dispatchReport, getHubChatsBackend, type DispatchedChat } from '../../kleron-tools/hub'
import { spacePmRoot, spaceStatusReport } from '../../kleron-tools/spaces'
import { runGh, type RunGhFn } from '../github'
import { postCommand } from './squadAsks'
import type {
  HandoffInput,
  JobChatState,
  PrFailedCheck,
  PrStateInfo,
  SquadAskActions,
  SquadCard
} from './squadHostTypes'
import {
  extractFailedRunIds,
  formatCiDigest,
  formatFailedChecksFallback,
  parsePrViewOutput
} from './squadReviews'
import type { BriefAttention } from './crossSpaceBrief'
import type { RoutingCard } from './SquadRouting'
import { squadWorktreeOf } from './squadHooks'
import { assignTaskToConversation } from '../../services/TaskWorktreeService'
import { boundTaskIdCache } from '../../kleron-tools/conversation'
import { startVerifyOnEntry } from '../../services/checks/verifyFlowMain'

export async function readCard(spaceId: string, cardId: string): Promise<SquadCard | null> {
  const entry = getSpaceEntry(spaceId)
  const pmRoot = entry ? spacePmRoot(entry) : null
  if (!pmRoot) return null
  const card = await kanbanServiceFor(pmRoot).getCard(cardId)
  if (!card) return null
  return { ...toSquadCard(card), ...workstreamOf(pmRoot, card.workstream) }
}

function workstreamOf(
  pmRoot: string,
  tag: string | undefined
): Pick<SquadCard, 'integrationBranch'> {
  if (!tag) return {}
  try {
    const ws = workstreamService.forRoot(pmRoot).getWorkstream(tag)
    return {
      ...(ws?.integrationBranch ? { integrationBranch: ws.integrationBranch } : {})
    }
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'squad',
      msg: 'reading workstream {tag} failed',
      data: { tag: tag, error: serializeError(err) }
    })
    return {}
  }
}

function toSquadCard(card: KanbanCard): SquadCard {
  return {
    id: card.taskId,
    ...(card.workstreamId ? { ref: card.workstreamId } : {}),
    ...(card.workstream ? { workstream: card.workstream } : {}),
    ...(card.labels?.length ? { labels: card.labels } : {}),
    ...(card.agent ? { agent: card.agent } : {}),
    ...(card.effort ? { effort: card.effort } : {}),
    title: card.title,
    body: card.body
  }
}

export async function fileBoardCard(spaceId: string, input: HandoffInput): Promise<SquadCard> {
  const entry = getSpaceEntry(spaceId)
  const pmRoot = entry ? spacePmRoot(entry) : null
  if (!pmRoot) throw new Error("The job's space can't be found, so there is no board to file on.")

  const card = await kanbanServiceFor(pmRoot).createCard({
    title: input.title,
    body: input.body,
    status: AGENT_TODO_STATUS,
    ...(input.workstream ? { workstream: input.workstream } : {}),
    ...(input.labels ? { labels: input.labels } : {})
  })
  return toSquadCard(card)
}

async function spaceBoard(spaceId: string): Promise<ReturnType<typeof kanbanServiceFor> | null> {
  const entry = getSpaceEntry(spaceId)
  const pmRoot = entry ? spacePmRoot(entry) : null
  if (!pmRoot) return null
  const svc = kanbanServiceFor(pmRoot)
  return (await svc.isInitialized()) ? svc : null
}

export async function readBoard(spaceId: string): Promise<RoutingCard[] | null> {
  const svc = await spaceBoard(spaceId)
  if (!svc) return null
  return (await svc.listCards()).map((c) => ({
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

export function spaceRootOf(spaceId: string): string | null {
  const entry = getSpaceEntry(spaceId)
  return entry ? spacePmRoot(entry) : null
}

export async function moveBoardCard(
  spaceId: string,
  cardId: string,
  status: string
): Promise<void> {
  const svc = await spaceBoard(spaceId)
  if (!svc) throw new Error("That space's board can't be read.")
  const previousStatus = (await svc.getCard(cardId))?.status
  startVerifyOnEntry(await svc.moveCard(cardId, status), previousStatus, spaceRootOf(spaceId))
}

export async function updateBoardCard(
  spaceId: string,
  cardId: string,
  patch: { branch?: string; prUrl?: string }
): Promise<void> {
  const svc = await spaceBoard(spaceId)
  if (!svc) return
  const card = await svc.getCard(cardId)
  if (!card) return
  const update: { branch?: string; prUrl?: string } = {}
  if (patch.branch && card.branch !== patch.branch) update.branch = patch.branch
  if (patch.prUrl && card.prUrl !== patch.prUrl) update.prUrl = patch.prUrl
  if (Object.keys(update).length === 0) return
  await svc.updateCard(cardId, update)
}

export function claimBoardCard(spaceId: string, cardId: string, chatId: string): void {
  const entry = getSpaceEntry(spaceId)
  const pmRoot = entry ? spacePmRoot(entry) : null
  if (!pmRoot) throw new Error("That space's board can't be read.")
  assignTaskToConversation(pmRoot, { taskId: cardId, conversationId: chatId, reassign: true })

  boundTaskIdCache.set(chatId, cardId)
}

export const liveSpaceIds = (): string[] => listLiveSpaces().map((s) => s.id)

const HUB_JOB_TAIL = 24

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

export function liveAttention(): BriefAttention[] {
  return listLiveSpaces().flatMap((s) =>
    (spaceStatusReport(s.id)?.attention ?? [])
      .filter((a) => a.kind !== 'squad')
      .map((a) => ({ spaceId: s.id, label: a.label, context: a.context, createdAt: a.createdAt }))
  )
}

export function readJobChat(chatId: string): JobChatState | null {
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

export function jobCheckout(job: Job): string {
  if (job.worktree && fs.existsSync(job.worktree)) return job.worktree
  return mainCheckout(job)
}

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

/**
 * Run `gh` best-effort: `gh pr checks` exits non-zero when checks fail even though stdout
 * carries the check table, and log fetches may fail transiently.
 */
async function runGhBestEffort(args: string[], cwd: string, gh: RunGhFn): Promise<string> {
  try {
    return await gh(args, cwd)
  } catch (err) {
    const cause = (err as { cause?: { stdout?: string } })?.cause
    if (typeof cause?.stdout === 'string' && cause.stdout.trim()) return cause.stdout
    return ''
  }
}

export async function readPrState(job: Job, gh: RunGhFn = runGh): Promise<PrStateInfo | null> {
  if (!job.prUrl) return null
  const out = await gh(
    ['pr', 'view', job.prUrl, '--json', 'state,headRefOid,statusCheckRollup'],
    jobCheckout(job)
  )
  return parsePrViewOutput(out)
}

export async function readPrCiDigest(
  job: Job,
  failedChecks: readonly PrFailedCheck[],
  gh: RunGhFn = runGh
): Promise<string> {
  if (!job.prUrl) return formatFailedChecksFallback(failedChecks)
  let cwd: string
  try {
    cwd = jobCheckout(job)
  } catch {
    return formatFailedChecksFallback(failedChecks)
  }
  const checksSummary = await runGhBestEffort(['pr', 'checks', job.prUrl], cwd, gh)
  const runIds = extractFailedRunIds(failedChecks).slice(0, 2)
  const logs: { runId: string; text: string }[] = []
  for (const runId of runIds) {
    const text = await runGhBestEffort(['run', 'view', runId, '--log-failed'], cwd, gh)
    if (text.trim()) logs.push({ runId, text })
  }
  return formatCiDigest(failedChecks, checksSummary, logs)
}

export const askActions: SquadAskActions = {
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
        if (!(await kanbanServiceFor(jobPmRoot(job)).deleteCard(target.id, { archive }))) {
          throw new Error(`No card ${target.id} on the board.`)
        }
        return
      }
      case 'doc': {
        const root = jobPmRoot(job)
        const archive = settingsService.get('archive.wiki')
        if (!(await new WikiService(() => root).delete(target.name, { archive }))) {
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
