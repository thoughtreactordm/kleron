// Hub chat cross-space tools, gated to Hub chats by `gateHub` in every mode; Familiar chats never
// get them. The window side lives behind `setHubChatsBackend` (wired by
// `ipc/hubDispatchHandlers.ts`), so this file stays electron-free.

import fs from 'fs'
import { z } from 'zod'
import { createGit } from '../git/gitService'
import { getSpaceWorkspace, isSpaceLive } from '../services/projectState'
import { kanbanServiceFor } from '../services/KanbanService'
import {
  countBoard,
  dispatchOutcome,
  type BoardCounts,
  type DispatchStatus,
  type DispatchStatusSnapshot,
  type PreparedWorktree,
  type SpaceEntry,
  type SpaceId,
  type SpaceStatusReport
} from '../../shared/spaces'
import type { Conversation, ConversationOrigin } from '../../shared/chatDb'
import {
  buildMissionWorktreeBranch,
  type MissionSettlementRequest,
  type MissionSettlementResult
} from '../../shared/missions'
import type { PermissionMode } from '../../shared/adapters/types'
import type { ReasoningEffort } from '../../shared/modelCapabilities'
import type { ChatMessagePart, ChatMessageRole } from '../../shared/chat'
import { declined, defineTool, errMessage, gateOr, textResult } from './core'
import { gateHub, gateHubDispatch } from './gate'
import { listSpaceEntries, resolveHubSpace, spacePmRoot, spaceStatusReport } from './spaces'

function age(since: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - since) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

/** The folder whose branch the space shows: a live workspace's active repo, else its own folder. */
function gitFolder(entry: SpaceEntry, pmRoot: string | null): string | null {
  const ws = getSpaceWorkspace(entry.id)
  if (ws) {
    const repo = ws.activeRepo
    if (repo.kind === 'worktree') return repo.path
    return ws.folders.find((f) => f.id === repo.folderId)?.path ?? pmRoot
  }
  if (entry.location.type === 'ssh') return null
  return entry.kind === 'project' ? entry.location.path : pmRoot
}

/** The checked-out branch, or null: not a repo, detached, or unreadable. */
async function branchOf(dir: string | null): Promise<string | null> {
  if (!dir || !fs.existsSync(dir)) return null
  try {
    const branch = (await createGit(dir).revparse(['--abbrev-ref', 'HEAD'])).trim()
    return branch && branch !== 'HEAD' ? branch : null
  } catch {
    // not a repo or git unreadable: the header says the branch is null (documented above)
    return null
  }
}

async function boardOf(pmRoot: string | null): Promise<BoardCounts | null> {
  if (!pmRoot || !fs.existsSync(pmRoot)) return null
  try {
    return countBoard(await kanbanServiceFor(pmRoot).getBoard())
  } catch {
    // the space has no readable board (none created yet, or unreadable): omit the counts
    return null
  }
}

/** One space as the agent sees it. Empty fields are left out, since agents call this often. */
async function describeSpace(entry: SpaceEntry, now: number): Promise<Record<string, unknown>> {
  const live = isSpaceLive(entry.id)
  const pmRoot = spacePmRoot(entry)
  const branch = await branchOf(gitFolder(entry, pmRoot))
  const board = await boardOf(pmRoot)
  const out: Record<string, unknown> = {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    ...(entry.pinned ? { pinned: true } : {}),
    state: live ? 'live' : entry.suspended ? 'suspended' : 'inactive'
  }
  if (live) {
    // A space not shown since launch has no report yet: nothing runs in it.
    const report = spaceStatusReport(entry.id)
    out.status = report?.status ?? 'idle'
    if (report?.attention.length) {
      out.needsYou = report.attention.map((a) => ({
        kind: a.kind,
        what: a.label,
        from: a.context,
        ...(a.conversationId ? { chatId: a.conversationId } : {}),
        age: age(a.createdAt, now)
      }))
    }
    if (report?.agents.length)
      out.agents = report.agents.map((a) => ({
        chat: a.name,
        step: a.step,
        ...(a.conversationId ? { chatId: a.conversationId } : {})
      }))
    if (report?.devServers.length) out.devServers = report.devServers
  }
  if (branch) out.branch = branch
  if (board) out.board = board
  if (!pmRoot) out.unreachable = true
  return out
}

export const spacesList = defineTool({
  name: 'kleron_spaces_list',
  description:
    'Hub chats: list every space (project or workspace) with its state (live, suspended, ' +
    'inactive), and for live spaces its status (running, idle, needs-you), what waits on the ' +
    'user (needsYou: kind, what, from which chat, age), the chats with a turn running and their ' +
    'current step, and dev servers. Every space also gets its branch and board counts ' +
    '(todo, doing, review). Use it to answer "what\'s live?" or "what\'s blocking X?", and to ' +
    'find the id or name to pass as "space" to the board and wiki tools.',
  inputSchema: {},
  gate: gateHub,
  async handler() {
    const entries = listSpaceEntries()
    if (entries.length === 0) {
      return textResult(JSON.stringify({ spaces: [], note: 'No spaces yet: open a project.' }))
    }
    const now = Date.now()
    const spaces = await Promise.all(entries.map((e) => describeSpace(e, now)))
    return textResult(JSON.stringify({ spaces }))
  }
})

export interface HubDispatchInput {
  /** Who dispatched it: a Hub chat, or a Familiar's job. */
  origin: ConversationOrigin
  entry: SpaceEntry
  prompt: string
  /** The chat's title. Defaults to the prompt's first line. */
  title?: string
  /** Exact catalog `AgentConfig.id` to use. */
  agentId?: string
  agent?: string
  model?: string
  /** Explicit reasoning effort (`null` = provider default; `undefined` = inherit sticky). */
  effort?: ReasoningEffort | null
  /** This chat's permission mode. Omitted, the space's own. */
  permissionMode?: PermissionMode
  /**
   * `true` cuts the usual throwaway worktree when the turn starts. A named one
   * is cut now, in the space's repo: a taken branch takes `-2`, `-3`… With
   * `path`, the worktree a parked job left is reused.
   */
  worktree: boolean | NamedWorktree
  /** Mission id when dispatched as part of a Hub Mission (forces an isolated mission worktree). */
  missionId?: string
  /** Milestone id within the Mission to link the child chat and worktree to. */
  milestoneId?: string
  /** Optional Kanban card id associated with the Mission milestone. */
  cardId?: string
}

/**
 * A squad Hub job's chat: made in the Hub's own db, tied to no space and with no worktree, as a
 * Familiar's thread is.
 */
export type HubJobDispatchInput = Omit<HubDispatchInput, 'entry' | 'worktree'>

export interface NamedWorktree {
  branch: string
  /** The folder a parked job left, to pick back up. */
  path?: string
  /** The local branch to cut it from. Without it, the repo's HEAD. */
  base?: string
}

export type HubDispatchOutcome =
  | {
      ok: true
      chatId: string
      agent: string
      brand?: string
      worktree: boolean
      /** The named worktree it runs in, as cut. */
      prepared?: PreparedWorktree
      woke: boolean
    }
  | {
      ok: false
      error: string
      /**
       * The space can't take work from this window (another instance holds it,
       * or its folder can't be reached): retrying won't help until you act.
       */
      lasting?: boolean
    }

/** A dispatched chat as its space's chat.db holds it. */
export interface DispatchedChat {
  conversation: Conversation
  /** The live space it belongs to, or null once that space isn't live. */
  spaceId: SpaceId | null
  spaceName: string | null
  messages: { role: ChatMessageRole; content: string; parts?: ChatMessagePart[] }[]
}

export interface HubChatsBackend {
  /** Wake the space if it isn't live, create the chat there and send the prompt. Resolves once the chat exists. */
  dispatch(input: HubDispatchInput): Promise<HubDispatchOutcome>
  /** Create a chat in the Hub and send the prompt (a squad Hub job). Resolves once the chat exists. */
  dispatchHub?(input: HubJobDispatchInput): Promise<HubDispatchOutcome>
  /** A chat by id, from any live space's db, or null. */
  read(chatId: string): DispatchedChat | null
}

let backend: HubChatsBackend | null = null

export interface MissionDispatchHooks {
  resolveWorktreeBranch(
    missionId: string,
    milestoneId?: string,
    fallbackMilestoneTitle?: string
  ): string
  dispatchFamiliarMilestone(input: {
    missionId: string
    milestoneId?: string
    familiarId: string
    spaceId: string
    prompt: string
    title?: string
    cardId?: string
  }): Promise<{
    job: { id: string; title: string; state: string; branch: string }
    milestone: { id: string; status: string; childChatId: string | null }
  }>
  settleMilestone?(input: MissionSettlementRequest): Promise<MissionSettlementResult>
}

let missionHooks: MissionDispatchHooks | null = null

/** Point Mission dispatch helpers at `MissionService`. `ipc/missionHandlers.ts` calls it once. */
export function setMissionDispatchHooks(next: MissionDispatchHooks | null): void {
  missionHooks = next
}

/** Point the dispatch tools at the window. `ipc/hubDispatchHandlers.ts` calls it once. */
export function setHubChatsBackend(next: HubChatsBackend | null): void {
  backend = next
}

/** The window side, for the squad host's jobs. Null until the window is wired. */
export function getHubChatsBackend(): HubChatsBackend | null {
  return backend
}

/**
 * How long a dispatched chat with no reply and no running turn still counts as
 * starting: the window reports its turn a beat after the dispatch returns, and a
 * worktree or a cold CLI takes a while to come up.
 */
export const DISPATCH_START_GRACE_MS = 90_000

/** The longest reply the result tool returns; longer ones are cut with a note. */
export const DISPATCH_REPLY_MAX = 12_000

export interface DispatchReport {
  status: DispatchStatus
  /** What it is doing now (running), or what waits on the user (needs-you). */
  detail?: string
  reply?: string
  error?: string
}

/**
 * A dispatched chat's state: needs you or running from the window's status report, else done or
 * failed from its last reply in the db. No reply after its last prompt and not running counts as
 * starting for a grace period, then as failed.
 */
export function dispatchReport(
  chat: DispatchedChat,
  report: SpaceStatusReport | null,
  now = Date.now()
): DispatchReport {
  const id = chat.conversation.id
  const waiting = report?.attention.filter((a) => a.conversationId === id) ?? []
  if (waiting.length > 0) {
    return { status: 'needs-you', detail: waiting.map((a) => a.label).join('; ') }
  }
  const running = report?.agents.find((a) => a.conversationId === id)
  if (running) return { status: 'running', detail: running.step || undefined }

  const outcome = dispatchOutcome(chat.messages)
  if (!outcome) {
    const starting =
      chat.spaceId !== null && now - chat.conversation.updatedAt < DISPATCH_START_GRACE_MS
    return starting
      ? { status: 'running', detail: 'starting' }
      : {
          status: 'failed',
          error:
            chat.spaceId === null
              ? 'Its space was closed before the chat replied.'
              : "The chat never replied: its agent didn't start, or the turn was cut off."
        }
  }
  const { content } = outcome.reply
  const text =
    content.length > DISPATCH_REPLY_MAX
      ? `${content.slice(0, DISPATCH_REPLY_MAX)}\n\n[… cut at ${DISPATCH_REPLY_MAX} characters; open the chat for the rest]`
      : content
  if (outcome.status === 'failed') return { status: 'failed', error: outcome.error, reply: text }
  return { status: 'done', reply: text }
}

export const spaceDispatch = defineTool({
  name: 'kleron_space_dispatch',
  description:
    'Hub chats: send work that edits code or runs commands to a space, as a new chat there ' +
    "(marked as started from the Hub). It runs with the space's default agent unless you name " +
    'a brand and model, on the live branch unless you ask for a worktree, and under the ' +
    "space's own permission mode: its prompts reach the Needs-you inbox. A space that isn't " +
    'live is woken in the background; the user stays where they are. Returns at once with the ' +
    'chat id; the work keeps going. Check on it later with kleron_space_result, only when the ' +
    'user asks or you need the outcome. Small board and wiki changes are done directly, not dispatched.',
  inputSchema: {
    space: z
      .string()
      .min(1)
      .describe('The space to work in: its id or name (see kleron_spaces_list)'),
    prompt: z
      .string()
      .min(1)
      .max(20_000)
      .describe(
        'The task, written for an agent starting cold in that space: what, where, done when'
      ),
    agent: z
      .string()
      .optional()
      .describe("A brand instead of the space's default agent, e.g. claude, openai, cursor, kiro"),
    model: z
      .string()
      .optional()
      .describe(
        'A model id (or the agent id) for that brand; omitted, the brand picks its default'
      ),
    worktree: z
      .boolean()
      .optional()
      .describe('Run in an isolated git worktree instead of the live branch. Only when asked'),
    missionId: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Mission id when dispatching for a Hub Mission; always forces an isolated mission worktree'
      ),
    milestoneId: z
      .string()
      .min(1)
      .optional()
      .describe('Milestone id within the Mission to link the child chat and worktree to'),
    cardId: z
      .string()
      .min(1)
      .optional()
      .describe('Optional Kanban card id associated with this Mission milestone')
  },
  gate: gateHubDispatch,
  async handler({ space, prompt, agent, model, worktree, missionId, milestoneId, cardId }, ctx) {
    if (!backend)
      return textResult('Dispatch is unavailable: the Kleron window is not ready.', true)
    const resolved = resolveHubSpace(space, 'read')
    if ('error' in resolved) return textResult(resolved.error, true)
    const origin: ConversationOrigin = {
      kind: 'hub',
      conversationId: ctx.conversationId,
      ...(missionId ? { missionId } : {}),
      ...(milestoneId ? { milestoneId } : {})
    }
    let resolvedWorktree: boolean | NamedWorktree = worktree ?? false
    if (missionId) {
      const firstLine = prompt.split('\n')[0] || 'milestone'
      const branch = missionHooks
        ? missionHooks.resolveWorktreeBranch(missionId, milestoneId, firstLine)
        : buildMissionWorktreeBranch(missionId, milestoneId ?? firstLine)
      resolvedWorktree = { branch }
    }
    try {
      const outcome = await backend.dispatch({
        origin,
        entry: resolved.entry,
        prompt,
        agent,
        model,
        worktree: resolvedWorktree,
        ...(missionId ? { missionId } : {}),
        ...(milestoneId ? { milestoneId } : {}),
        ...(cardId ? { cardId } : {})
      })
      if (!outcome.ok) return textResult(outcome.error, true)
      return textResult(
        JSON.stringify({
          chatId: outcome.chatId,
          space: resolved.entry.name,
          spaceId: resolved.entry.id,
          agent: outcome.agent,
          worktree: outcome.worktree,
          ...(outcome.prepared
            ? { worktreePath: outcome.prepared.path, branchName: outcome.prepared.branch }
            : {}),
          ...(outcome.woke ? { woke: true } : {}),
          note: 'Started. Carry on; read the outcome later with kleron_space_result.'
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(`Couldn't dispatch to ${resolved.entry.name}: ${errMessage(err)}`, true)
    }
  }
})

export const missionDispatchFamiliar = defineTool({
  name: 'kleron_mission_dispatch_familiar',
  description:
    'Hub Missions: dispatch a Familiar-targeted milestone to a Familiar in the squad, linking the ' +
    'resulting job and child chat back to the Mission milestone so completion, asks, and failures ' +
    'flow into Mission lifecycle callbacks.',
  inputSchema: {
    missionId: z.string().min(1).describe('The Mission id this milestone belongs to'),
    milestoneId: z
      .string()
      .min(1)
      .optional()
      .describe('Existing milestone id to link; omitted creates a new Familiar milestone'),
    familiar: z.string().min(1).describe('The Familiar id to run the milestone (e.g. "pip")'),
    space: z
      .string()
      .min(1)
      .describe('The space to work in: its id or name (see kleron_spaces_list)'),
    prompt: z
      .string()
      .min(1)
      .max(20_000)
      .describe('Full instructions for the Familiar job: what, where, done when'),
    title: z.string().optional().describe('Short milestone title'),
    cardId: z.string().min(1).optional().describe('Optional Kanban card id for the Familiar job')
  },
  gate: gateHubDispatch,
  async handler({ missionId, milestoneId, familiar, space, prompt, title, cardId }) {
    if (!missionHooks) {
      return textResult('Mission dispatch is unavailable: the Kleron window is not ready.', true)
    }
    const resolved = resolveHubSpace(space, 'read')
    if ('error' in resolved) return textResult(resolved.error, true)
    try {
      const { job, milestone } = await missionHooks.dispatchFamiliarMilestone({
        missionId,
        ...(milestoneId ? { milestoneId } : {}),
        familiarId: familiar.trim().toLowerCase(),
        spaceId: resolved.entry.id,
        prompt,
        ...(title ? { title } : {}),
        ...(cardId ? { cardId } : {})
      })
      return textResult(
        JSON.stringify({
          missionId,
          milestoneId: milestone.id,
          jobId: job.id,
          familiar: familiar.trim().toLowerCase(),
          space: resolved.entry.name,
          spaceId: resolved.entry.id,
          status: milestone.status,
          branchName: job.branch || null,
          ...(milestone.childChatId ? { childChatId: milestone.childChatId } : {}),
          note: 'Queued for the Familiar. Completion, asks, and failures update this milestone automatically.'
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(`Couldn't dispatch to Familiar "${familiar}": ${errMessage(err)}`, true)
    }
  }
})

export const missionSettle = defineTool({
  name: 'kleron_mission_settle',
  description:
    'Hub Missions: inspect, merge, open a GitHub PR for, or clean up a Mission milestone worktree. ' +
    '`mode: "inspect"` is read-only and checks commits, diffstat, active checkout cleanliness, and ' +
    'potential merge conflicts without touching any files. `mode: "merge"`, `"pr"`, and `"cleanup"` ' +
    'require explicit user approval via an approval card before mutating git or opening a PR.',
  inputSchema: {
    missionId: z.string().min(1).describe('The Mission id'),
    milestoneId: z.string().min(1).describe('The milestone id whose worktree to settle'),
    mode: z
      .enum(['inspect', 'merge', 'pr', 'cleanup'])
      .describe(
        'inspect (read-only diff and conflict check), merge (merge into target branch and clean up), ' +
          'pr (push branch, open GitHub PR, and clean up local worktree), or cleanup (remove worktree and temporary branch)'
      ),
    targetBranch: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Target branch to inspect, merge, or target with a PR (defaults to the space active branch)'
      ),
    prTitle: z.string().min(1).optional().describe('Pull request title when mode is "pr"'),
    prBody: z.string().optional().describe('Pull request body when mode is "pr"')
  },
  gate: gateHubDispatch,
  async handler({ missionId, milestoneId, mode, targetBranch, prTitle, prBody }, ctx) {
    if (!missionHooks?.settleMilestone) {
      return textResult('Mission settlement is unavailable: the Kleron window is not ready.', true)
    }

    const request: MissionSettlementRequest = {
      missionId,
      milestoneId,
      mode,
      ...(targetBranch ? { targetBranch } : {}),
      ...(prTitle ? { prTitle } : {}),
      ...(prBody ? { prBody } : {})
    }

    if (mode !== 'inspect') {
      // Preview details safely before asking for user approval so the approval card is concrete.
      const preview =
        mode === 'merge' || mode === 'pr'
          ? await missionHooks
              .settleMilestone({
                missionId,
                milestoneId,
                mode: 'inspect',
                ...(targetBranch ? { targetBranch } : {})
              })
              .catch(() => null)
          : null

      const summary = preview?.summary
      const branchDesc = summary ? `"${summary.branchName}"` : `milestone ${milestoneId}`
      const targetDesc = summary?.targetBranch
        ? `"${summary.targetBranch}"`
        : targetBranch
          ? `"${targetBranch}"`
          : 'the target branch'
      const statsDesc = summary
        ? ` (${summary.commitCount} commit${summary.commitCount === 1 ? '' : 's'}, ${summary.filesChanged} file${summary.filesChanged === 1 ? '' : 's'} changed)`
        : ''
      const actionMessage =
        mode === 'merge'
          ? `Merge Mission worktree ${branchDesc} into ${targetDesc}${statsDesc} and clean up the worktree?`
          : mode === 'pr'
            ? `Push Mission worktree ${branchDesc}, open a pull request targeting ${targetDesc}${statsDesc}, and clean up the local worktree?`
            : `Remove Mission worktree and temporary branch for ${branchDesc}?`

      const gate = await gateOr(
        ctx,
        'kleron_mission_settle',
        {
          missionId,
          milestoneId,
          mode,
          ...(targetBranch ? { targetBranch } : {}),
          ...(summary
            ? { branchName: summary.branchName, targetBranch: summary.targetBranch }
            : {}),
          ...(prTitle ? { prTitle } : {})
        },
        actionMessage
      )
      if ('error' in gate) return gate.error
      if (!gate.allowed) return declined(`settle milestone (${mode})`, gate.message)
    }

    try {
      const result = await missionHooks.settleMilestone(request)
      return textResult(JSON.stringify(result), !result.ok)
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(`Couldn't settle milestone (${mode}): ${errMessage(err)}`, true)
    }
  }
})

export const spaceResult = defineTool({
  name: 'kleron_space_result',
  description:
    'Hub chats: how a chat started with kleron_space_dispatch is doing: status (running, ' +
    'needs-you, done, failed), what it is doing or waiting on, and its final reply once done. ' +
    "Doesn't wait: call it again later if it is still running.",
  inputSchema: {
    chatId: z.string().min(1).describe('The chat id kleron_space_dispatch returned')
  },
  gate: gateHub,
  async handler({ chatId }) {
    if (!backend)
      return textResult('Results are unavailable: the Kleron window is not ready.', true)
    const chat = backend.read(chatId)
    if (!chat) {
      return textResult(
        `No chat "${chatId}" in any live space. Its space may be closed: open it to read the chat there.`,
        true
      )
    }
    if (chat.conversation.origin?.kind !== 'hub') {
      return textResult(`"${chatId}" wasn't dispatched from the Hub.`, true)
    }
    const report = chatReport(chat)
    return textResult(
      JSON.stringify({
        chatId,
        title: chat.conversation.title,
        ...(chat.spaceName ? { space: chat.spaceName } : {}),
        ...report
      })
    )
  }
})

function chatReport(chat: DispatchedChat): DispatchReport {
  return dispatchReport(chat, chat.spaceId ? spaceStatusReport(chat.spaceId) : null)
}

/**
 * The Hub's dispatch card asks this (`hub:dispatch-status`) when the chat's turn
 * isn't in the window's memory: after a relaunch, or once it was evicted. Null
 * when no live space has the chat, or it wasn't dispatched from the Hub.
 */
export function dispatchStatusSnapshot(chatId: string): DispatchStatusSnapshot | null {
  const chat = backend?.read(chatId)
  if (!chat || chat.conversation.origin?.kind !== 'hub') return null
  const { status, error } = chatReport(chat)
  return { status, spaceId: chat.spaceId, ...(error ? { error } : {}) }
}
