// familiar/squad/squadThreadsMain.ts — the electron side of the Familiars' Hub
// threads (spec-familiar-squad §7: R12, R23, R25, U15). It wires the thread
// lookup and steers (`squadThreads.ts`) and the thread tools to the running
// squad, posts job lines to the window, and serves the renderer's thread store
// (`stores/squadThreads.ts`), which owns the threads' messages.

import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import {
  OPEN_JOB_STATES,
  isHubJob,
  type Familiar,
  type FamiliarId,
  type Job,
  type JobState,
  type SquadAskRecord
} from '../../../shared/familiar/squad'
import {
  SQUAD_DELIVER_CHANNEL,
  SQUAD_MIRROR_CHANNEL,
  SQUAD_THREAD_LINE_CHANNEL,
  jobLine,
  jobLineEvent,
  type SquadDeliverReply,
  type SquadAskView,
  type SquadDeliverRequest,
  type SquadMirrorReply,
  type SquadFamiliarStatus,
  type SquadSummary,
  type SquadMessageRoute,
  type SquadRosterEntry,
  type SquadRouteOutcome
} from '../../../shared/familiar/squadThread'
import type { CreateMessageInput } from '../../../shared/chatDb'
import { DETACHED_TASK_OWNER_PREFIX } from '../../../shared/streamEvents'
import { compactConversationMessages, getConversation } from '../../services/ChatDatabase'
import { SCRATCH_PROJECT_KEY, chatDbRouter } from '../../services/chatDbRouting'
import { hostCompletion } from '../../services/delegate'
import { broadcast } from '../../services/windowBroadcast'
import { getMainWindow } from '../../window/WindowManager'
import { setSquadThreadToolsBackend } from '../../kleron-tools/squad'
import { listSpaceEntries, resolveHubSpace } from '../../kleron-tools/spaces'
import type { SquadHost } from './SquadHost'
import type { SquadRoster } from './SquadRoster'
import type { SquadConnector } from './squadConnector'
import type { SquadRouting } from './SquadRouting'
import {
  AskLineCoalescer,
  hubSquadSteer,
  setSquadThreadsBackend,
  threadSteer
} from './squadThreads'
import { handleIpc, onIpcMessage } from '../../ipc/typedIpc'

export interface ThreadDeps {
  roster: SquadRoster
  host: SquadHost
  routing: SquadRouting
  /** The chat app's side, for replies mirrored back to it (U33). */
  chatApp?: Pick<SquadConnector, 'mirror'>
}

/** The squad's thread side, while it runs: what the host calls on a job's change. */
export interface RunningThreads {
  onJobState(job: Job, from: JobState, before: Job): void
  onAsk(rec: SquadAskRecord, job: Job): void
  close(): void
}

/** How many of a Familiar's jobs its thread's steer lists. */
const STEER_RECENT_JOBS = 8

/** How long the window gets to deliver a message. Well inside the 60s MCP limit. */
const DELIVER_TIMEOUT_MS = 30_000

const SUMMARY_OWNER = `${DETACHED_TASK_OWNER_PREFIX}squad-thread`
const SUMMARY_TIMEOUT_SECONDS = 120

const pending = new Map<string, (outcome: SquadRouteOutcome) => void>()

/** The Familiar whose thread a Hub conversation is. */
function threadFamiliar(roster: SquadRoster, conversationId: string): Familiar | null {
  const origin = getConversation(SCRATCH_PROJECT_KEY, conversationId)?.origin
  if (origin?.kind !== 'squad') return null
  return roster.squad.familiars.find((f) => f.id === origin.familiar) ?? null
}

/** The Familiar whose Hub job a Hub conversation is (the brief, U34). */
function hubJobFamiliar(roster: SquadRoster, conversationId: string): Familiar | null {
  const origin = getConversation(SCRATCH_PROJECT_KEY, conversationId)?.origin
  if (origin?.kind !== 'squad-job') return null
  return roster.squad.familiars.find((f) => f.id === origin.familiar) ?? null
}

/**
 * Ask the window to deliver a message to the squad: `kleron_squad_message`,
 * or `@name …` from the chat app (`fromChatApp`, U33), whose reply the window
 * mirrors back over {@link SQUAD_MIRROR_CHANNEL}.
 */
export function askWindow(
  text: string,
  familiar?: FamiliarId,
  fromChatApp = false
): Promise<SquadRouteOutcome> {
  const win = getMainWindow()
  if (!win || win.isDestroyed()) {
    return Promise.resolve({ error: 'The Kleron window is closed.' })
  }
  const request: SquadDeliverRequest = {
    requestId: crypto.randomUUID(),
    text,
    ...(familiar ? { familiar } : {}),
    ...(fromChatApp ? { fromChatApp } : {})
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(request.requestId)
      resolve({
        error:
          "The Kleron window didn't confirm the message in time. It may still have gone: look " +
          "in the Familiar's thread before sending it again."
      })
    }, DELIVER_TIMEOUT_MS)
    pending.set(request.requestId, (outcome) => {
      clearTimeout(timer)
      pending.delete(request.requestId)
      resolve(outcome)
    })
    win.webContents.send(SQUAD_DELIVER_CHANNEL, request)
  })
}

export function startThreads({ roster, host }: ThreadDeps): RunningThreads {
  /**
   * The Familiar a Hub job's chat starts a job for. Only once the brief's own
   * turn is over: what follows is the owner talking in that chat, so the
   * unattended run never starts work by itself (U34).
   */
  const hubJobStarter = (conversationId: string): Familiar => {
    const familiar = hubJobFamiliar(roster, conversationId)
    if (!familiar) throw new Error("This chat isn't a Familiar's thread or Hub job.")
    const job = host.jobFor({ chatId: conversationId })
    if (job && OPEN_JOB_STATES.includes(job.state)) {
      throw new Error(
        'The brief is still running, and it only reads. Propose the work in your last ' +
          'message: once the owner asks for it in this chat, start the job.'
      )
    }
    return familiar
  }

  setSquadThreadsBackend({
    familiarOf: (conversationId) => threadFamiliar(roster, conversationId),
    hubJobOf: (conversationId) => hubJobFamiliar(roster, conversationId),
    steer: (conversationId) => {
      const familiar = threadFamiliar(roster, conversationId)
      if (familiar) {
        const spaces = listSpaceEntries()
        return threadSteer(
          familiar,
          host.jobsOf(familiar.id, STEER_RECENT_JOBS),
          host.threadMemory(familiar.id),
          (id) => spaces.find((e) => e.id === id)?.name ?? id
        )
      }
      if (!chatDbRouter.isHubChat(conversationId)) return null
      // A Hub job has its brief: it isn't a chat passing messages to the squad.
      if (hubJobFamiliar(roster, conversationId)) return null
      return hubSquadSteer(roster.squad.familiars.filter((f) => f.on))
    }
  })
  setSquadThreadToolsBackend({
    startThreadJob: ({ conversationId, space, message, cardId }) => {
      const familiar = threadFamiliar(roster, conversationId) ?? hubJobStarter(conversationId)
      const resolved = resolveHubSpace(space, 'read')
      if ('error' in resolved) throw new Error(resolved.error)
      return host.startJob({
        familiar: familiar.id,
        spaceId: resolved.entry.id,
        ...(cardId ? { cardId } : { message })
      })
    },
    deliver: ({ text, familiar }) => {
      if (familiar && !roster.squad.familiars.some((f) => f.id === familiar)) {
        return Promise.resolve({ error: `No Familiar is called "${familiar}".` })
      }
      return askWindow(text, familiar)
    },
    remember: ({ conversationId, space, input }) => {
      const familiar = threadFamiliar(roster, conversationId)
      if (!familiar) throw new Error("This chat isn't a Familiar's thread.")
      let spaceId: string | null = null
      if (space) {
        const resolved = resolveHubSpace(space, 'read')
        if ('error' in resolved) throw new Error(resolved.error)
        spaceId = resolved.entry.id
      }
      return host.threadRemember(familiar.id, spaceId, input)
    },
    recall: ({ conversationId, ids }) => {
      const familiar = threadFamiliar(roster, conversationId)
      if (!familiar) throw new Error("This chat isn't a Familiar's thread.")
      return host.threadRecall(familiar.id, ids)
    }
  })
  const askLines = new AskLineCoalescer((line) => broadcast(SQUAD_THREAD_LINE_CHANNEL, line))
  return {
    onJobState(job, from, before) {
      if (from === 'running' && job.state !== 'running') askLines.flushJob(job.id)
      const firstStart = from === 'queued' || before.startedAt === undefined
      const event = jobLineEvent(job.state, from, firstStart)
      if (!event) return
      const note =
        event === 'stuck' || event === 'checks-failed'
          ? job.waitReason
          : // The brief, whole: the checkpoint is cut short (U36).
            event === 'done' && isHubJob(job)
            ? (host.briefOf(job.id)?.body ?? job.checkpoint?.summary)
            : // A job with no card has nowhere else to show what it found (R30).
              event === 'done' && !job.cardId
              ? job.checkpoint?.summary
              : event === 'done' && job.landedOn
                ? `Landed on ${job.landedOn}`
                : undefined
      const detail =
        event === 'checks-failed' && job.verifyFailure?.digest
          ? job.verifyFailure.digest.split('\n').slice(0, 12).join('\n').trim()
          : undefined
      broadcast(SQUAD_THREAD_LINE_CHANNEL, jobLine(job, event, { note, detail }))
    },
    onAsk(rec, job) {
      askLines.push(rec, job)
    },
    close() {
      askLines.dispose()
      setSquadThreadsBackend(null)
      setSquadThreadToolsBackend(null)
      for (const resolve of pending.values()) resolve({ error: 'The squad stopped.' })
    }
  }
}

/** The renderer's thread store reads and writes through these (call once). */
export function installThreadIpc(get: () => ThreadDeps | null): void {
  const need = (): ThreadDeps => {
    const deps = get()
    if (!deps) throw new Error('The squad is off: turn on Familiar first.')
    return deps
  }
  handleIpc('squad:roster', (): SquadRosterEntry[] =>
    (get()?.roster.squad.familiars ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      avatar: f.avatar,
      outcome: f.outcome,
      on: f.on,
      agent: f.agent ?? null,
      ...(f.effort !== undefined ? { effort: f.effort } : {})
    }))
  )
  // The strip's tiles and peeks (R24, U1), and the peek's Pause.
  handleIpc('squad:status', (): SquadFamiliarStatus[] => {
    const deps = get()
    return deps ? deps.host.statuses(deps.roster.squad.familiars) : []
  })
  // Needs you's squad rows (R23, U2): the open asks the tiles count.
  handleIpc('squad:asks', (): SquadAskView[] => {
    const deps = get()
    return deps ? deps.host.askViews(deps.roster.squad.familiars) : []
  })
  // The Hub's Squad box (U3, U18).
  handleIpc('squad:summary', async (): Promise<SquadSummary | null> => {
    const deps = get()
    return deps ? deps.host.summary(deps.roster.squad.familiars) : null
  })
  // No `familiar`: the whole squad (U18).
  handleIpc('squad:pause', (_e, input: { familiar?: FamiliarId; paused: boolean }) => {
    const { host } = need()
    if (input.paused) host.pause(input.familiar)
    else host.resume(input.familiar)
  })
  // Switching on and off and the domain file are the squad list's, in squadMain (U7).
  // A Familiar's recent work is its job chats (R23), and steering needs the running one (U15).
  handleIpc('squad:jobs', (_e, familiar: FamiliarId) => get()?.host.jobsOf(familiar) ?? [])
  handleIpc('squad:route-message', (_e, text: string): Promise<SquadMessageRoute> =>
    need().routing.routeMessage(text)
  )
  handleIpc(
    'squad:summarize-thread',
    async (_e, input: { name: string; transcript: string }): Promise<string | null> => {
      const scratch = path.join(app.getPath('userData'), 'familiar', 'squad-scratch')
      fs.mkdirSync(scratch, { recursive: true })
      const done = await hostCompletion({
        owner: SUMMARY_OWNER,
        prompt: summaryPrompt(input.name, input.transcript),
        cwd: scratch,
        hints: { taskClass: 'writing', maxTier: 'cheap' },
        timeoutSeconds: SUMMARY_TIMEOUT_SECONDS
      })
      return done?.text.trim() || null
    }
  )
  handleIpc(
    'squad:compact-thread',
    (
      _e,
      input: {
        conversationId: string
        foldIds: string[]
        summary: Omit<CreateMessageInput, 'sortOrder'>
      }
    ) => {
      const origin = getConversation(SCRATCH_PROJECT_KEY, input.conversationId)?.origin
      if (origin?.kind !== 'squad') throw new Error("That chat isn't a Familiar's thread.")
      compactConversationMessages(
        SCRATCH_PROJECT_KEY,
        input.conversationId,
        input.foldIds,
        input.summary
      )
    }
  )
  onIpcMessage('squad:deliver-reply', (_e, reply: SquadDeliverReply) => {
    pending.get(reply.requestId)?.(reply.outcome)
  })
  onIpcMessage(SQUAD_MIRROR_CHANNEL, (_e, reply: SquadMirrorReply) => {
    if (typeof reply?.familiar !== 'string' || typeof reply.text !== 'string') return
    get()
      ?.chatApp?.mirror(reply.familiar, reply.text)
      .catch((err) => console.warn('[squad] mirroring a reply to the chat app failed:', err))
  })
}

function summaryPrompt(name: string, transcript: string): string {
  return [
    `Below is the older part of a chat between a developer (the owner) and ${name}, an AI agent ` +
      'that works for them. Summarize it for the agent to read back later, in under 250 words.',
    'Keep what still matters: decisions, preferences the owner stated, open questions, and ' +
      'anything promised for later. Leave out pleasantries and finished small talk. Write short ' +
      'markdown bullets in the past tense, naming the owner as "you". Reply with the bullets only.',
    '',
    '<transcript>',
    transcript,
    '</transcript>'
  ].join('\n')
}
