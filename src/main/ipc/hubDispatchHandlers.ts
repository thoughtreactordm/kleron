// Dispatch wakes a non-live space in main, then asks the main window to start the chat, since the
// window owns chat state and the send path. The window answers once the chat exists, before the
// turn runs, so the tool returns at once (MCP calls die at 60s).
import { randomUUID } from 'crypto'
import { getMainWindow } from '../window/WindowManager'
import { openSpaceInMain } from './spaceLifecycle'
import { getSpaceEntry } from './spaceHandlers'
import {
  getLivePmRoots,
  getSpacePmRoot,
  getSpaceWorkspace,
  isSpaceLive,
  spaceIdForPmRoot
} from '../services/projectState'
import { settingsService } from '../services/SettingsService'
import { chatDbRouter } from '../services/chatDbRouting'
import { getConversation, getMessagesByConversation } from '../services/ChatDatabase'
import { errMessage } from '../kleron-tools/core'
import { MissingBaseError, NotARepoError, prepareJobWorktree } from '../familiar/squad/jobWorktree'
import { isGitWorkTree } from '../git/WorktreeService'
import { missionService } from '../services/MissionService'
import {
  dispatchStatusSnapshot,
  setHubChatsBackend,
  type DispatchedChat,
  type HubDispatchInput,
  type HubDispatchOutcome,
  type HubJobDispatchInput,
  type NamedWorktree
} from '../kleron-tools/hub'
import type { ConversationOrigin } from '../../shared/chatDb'
import {
  describeClaimHolder,
  localPath,
  type FamiliarsSkip,
  type HubDispatchReply,
  type PreparedWorktree,
  type HubDispatchRequest,
  type HubJobDispatchRequest,
  type SpaceId
} from '../../shared/spaces'
import { handleIpc, onIpcMessage } from './typedIpc'

/** How long the window gets to create the chat. Well inside the 60s MCP limit. */
const REPLY_TIMEOUT_MS = 30_000

/** The messages the result reads: the tail holds the last prompt and its reply. */
const RESULT_TAIL = 24

const pending = new Map<string, (reply: HubDispatchReply) => void>()

/**
 * Where a new chat in the space works: what the composer would pin there
 * (`chat.defaultCwd`). A squad job cuts its worktree here.
 */
export function defaultCwd(id: SpaceId): string | null {
  const pmRoot = getSpacePmRoot(id)
  const ws = getSpaceWorkspace(id)
  if (!ws || settingsService.get('chat.defaultCwd') === 'pmRoot') return pmRoot
  const repo = ws.activeRepo
  if (repo.kind === 'worktree') return repo.path
  return ws.folders.find((f) => f.id === repo.folderId && f.available)?.path ?? pmRoot
}

/**
 * Why Familiars' automatic runs skip a space, or null when they run there. A job cuts its worktree
 * in `defaultCwd`, so that folder needs git. No git comes first: the Hub greys the switch out for
 * it, since switching on can't help.
 */
export async function familiarsSkip(id: SpaceId): Promise<FamiliarsSkip | null> {
  const cwd = defaultCwd(id)
  if (!cwd || !(await isGitWorkTree(cwd))) return 'no-git'
  return getSpaceEntry(id)?.familiarsOff ? 'off' : null
}

/** Make the space live in main without showing it. */
function wake(
  input: HubDispatchInput
): { ok: true; woke: boolean } | { ok: false; error: string; lasting: true } {
  const { entry } = input
  if (isSpaceLive(entry.id)) return { ok: true, woke: false }
  const at = localPath(entry)
  if (!at) {
    return { ok: false, lasting: true, error: `${entry.name} can't be reached from this machine.` }
  }
  const opened = openSpaceInMain({ kind: entry.kind, path: at, name: entry.name })
  if (opened.ok) return { ok: true, woke: true }
  if (opened.reason === 'claimed') {
    return {
      ok: false,
      lasting: true,
      error: `${entry.name} is open in ${describeClaimHolder(opened.holder)}, so this window can't run work in it.`
    }
  }
  return {
    ok: false,
    lasting: true,
    error:
      `${entry.name} couldn't be opened` +
      (opened.unavailable.length ? `: ${opened.unavailable.join(', ')} unavailable.` : '.')
  }
}

/** Ask the window to start a chat, on `channel`; `where` names where to look if the reply is late. */
function ask(
  channel: 'hub:dispatch' | 'hub:dispatch-hub',
  request: HubDispatchRequest | HubJobDispatchRequest,
  where: string
): Promise<HubDispatchReply> {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) {
    return Promise.resolve({
      requestId: request.requestId,
      ok: false,
      error: 'The Kleron window is closed.'
    })
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(request.requestId)
      resolve({
        requestId: request.requestId,
        ok: false,
        error:
          "The Kleron window didn't confirm the chat in time. It may still have started: " +
          `look in ${where} before dispatching again.`
      })
    }, REPLY_TIMEOUT_MS)
    pending.set(request.requestId, (reply) => {
      clearTimeout(timer)
      pending.delete(request.requestId)
      resolve(reply)
    })
    win.webContents.send(channel, request)
  })
}

async function dispatch(input: HubDispatchInput): Promise<HubDispatchOutcome> {
  const woken = wake(input)
  if (!woken.ok) return woken
  const { entry } = input
  const pmRoot = getSpacePmRoot(entry.id)
  const cwd = defaultCwd(entry.id)
  const at = localPath(entry)
  if (!pmRoot || !cwd || !at) {
    return { ok: false, lasting: true, error: `${entry.name} has no folder to work in.` }
  }
  const missionId =
    input.missionId ?? (input.origin.kind === 'hub' ? input.origin.missionId : undefined)
  const milestoneId =
    input.milestoneId ?? (input.origin.kind === 'hub' ? input.origin.milestoneId : undefined)
  const origin: ConversationOrigin =
    input.origin.kind === 'hub' && missionId
      ? {
          ...input.origin,
          missionId,
          ...(milestoneId ? { milestoneId } : {})
        }
      : input.origin

  // Mission space dispatches always run in an isolated mission/<mission-slug>/<milestone-slug>
  // worktree, even if the caller omitted `worktree` or passed `false`.
  let worktreeSpec: boolean | NamedWorktree = input.worktree
  if (missionId && typeof worktreeSpec !== 'object') {
    const firstLine = input.title ?? input.prompt.split('\n')[0]
    worktreeSpec = {
      branch: missionService.resolveWorktreeBranch(missionId, milestoneId, firstLine)
    }
  }

  let prepared: PreparedWorktree | undefined
  if (typeof worktreeSpec === 'object') {
    try {
      const { branch, path, base } = worktreeSpec
      prepared = await prepareJobWorktree(cwd, branch, path, base, {
        squadHooks: origin.kind === 'squad-job'
      })
    } catch (err) {
      // surfaced: returned to the caller as ok:false with the worktree error
      return {
        ok: false,
        error: `Couldn't cut a worktree in ${entry.name}: ${errMessage(err)}`,
        // A base that isn't there, or a folder with no repo, won't change by retrying: it waits for you.
        ...(err instanceof MissingBaseError || err instanceof NotARepoError
          ? { lasting: true as const }
          : {})
      }
    }
  }
  const reply = await ask(
    'hub:dispatch',
    {
      requestId: randomUUID(),
      spaceId: entry.id,
      space: { kind: entry.kind, path: at, name: entry.name, pmRoot },
      cwd,
      origin,
      prompt: input.prompt,
      ...(input.title ? { title: input.title } : {}),
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.agent ? { agent: input.agent } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.effort !== undefined ? { effort: input.effort } : {}),
      ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
      worktree: prepared ?? worktreeSpec === true
    },
    `${entry.name}'s chats`
  )
  if (!reply.ok) return { ok: false, error: reply.error }
  if (missionId) {
    missionService.recordSpaceDispatch({
      missionId,
      ...(milestoneId ? { milestoneId } : {}),
      spaceId: entry.id,
      childChatId: reply.chatId,
      worktreePath: prepared?.path ?? null,
      branchName: prepared?.branch ?? null,
      ...(input.cardId !== undefined ? { cardId: input.cardId } : {}),
      title: input.title ?? input.prompt.split('\n')[0]
    })
  }
  return {
    ok: true,
    chatId: reply.chatId,
    agent: reply.agent,
    ...(reply.brand ? { brand: reply.brand } : {}),
    worktree: reply.worktree,
    ...(prepared ? { prepared } : {}),
    woke: woken.woke
  }
}

/** A squad Hub job's chat: in the Hub, so nothing to wake or cut. */
async function dispatchHub(input: HubJobDispatchInput): Promise<HubDispatchOutcome> {
  const reply = await ask(
    'hub:dispatch-hub',
    {
      requestId: randomUUID(),
      origin: input.origin,
      prompt: input.prompt,
      ...(input.title ? { title: input.title } : {}),
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.agent ? { agent: input.agent } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.effort !== undefined ? { effort: input.effort } : {}),
      ...(input.permissionMode ? { permissionMode: input.permissionMode } : {})
    },
    "the Hub's chats"
  )
  if (!reply.ok) return { ok: false, error: reply.error }
  return {
    ok: true,
    chatId: reply.chatId,
    agent: reply.agent,
    ...(reply.brand ? { brand: reply.brand } : {}),
    worktree: false,
    woke: false
  }
}

/** A chat from the live spaces' dbs, its own first when the router knows it. */
function read(chatId: string): DispatchedChat | null {
  const live = getLivePmRoots()
  const home = chatDbRouter.homeOf(chatId)
  const roots = home && live.includes(home) ? [home, ...live.filter((r) => r !== home)] : live
  for (const root of roots) {
    const conversation = getConversation(root, chatId)
    if (!conversation) continue
    chatDbRouter.pin(root, [chatId])
    const spaceId = spaceIdForPmRoot(root)
    const { messages } = getMessagesByConversation(root, chatId, { limit: RESULT_TAIL })
    return {
      conversation,
      spaceId,
      spaceName: spaceId ? (getSpaceEntry(spaceId)?.name ?? null) : null,
      messages
    }
  }
  return null
}

export function registerHubDispatchHandlers(): void {
  setHubChatsBackend({ dispatch, dispatchHub, read })
  missionService.setChatReader(read)
  handleIpc('hub:dispatch-status', (_event, chatId: unknown) =>
    typeof chatId === 'string' ? dispatchStatusSnapshot(chatId) : null
  )
  // The Hub's space cards and Squad box show what automatic runs skip.
  handleIpc('spaces:familiarsSkip', (_event, id: unknown) =>
    typeof id === 'string' ? familiarsSkip(id) : null
  )
  onIpcMessage('hub:dispatch-reply', (event, reply: HubDispatchReply) => {
    if (event.sender !== getMainWindow()?.webContents) return
    if (reply && typeof reply.requestId === 'string') pending.get(reply.requestId)?.(reply)
  })
}
