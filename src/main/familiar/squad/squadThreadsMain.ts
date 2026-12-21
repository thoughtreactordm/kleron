// The electron side of the Hub threads: wires steers and thread tools to the running squad and
// serves the renderer's thread store.
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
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
  jobLineNote,
  setSquadThreadsBackend,
  threadSteer
} from './squadThreads'
import { handleIpc, onIpcMessage } from '../../ipc/typedIpc'

export interface ThreadDeps {
  roster: SquadRoster
  host: SquadHost
  routing: SquadRouting

  chatApp?: Pick<SquadConnector, 'mirror'>
}

export interface RunningThreads {
  onJobState(job: Job, from: JobState, before: Job): void
  onAsk(rec: SquadAskRecord, job: Job): void
  close(): void
}

const STEER_RECENT_JOBS = 8

const DELIVER_TIMEOUT_MS = 30_000

const SUMMARY_OWNER = `${DETACHED_TASK_OWNER_PREFIX}squad-thread`
const SUMMARY_TIMEOUT_SECONDS = 120

const pending = new Map<string, (outcome: SquadRouteOutcome) => void>()

function threadFamiliar(roster: SquadRoster, conversationId: string): Familiar | null {
  const origin = getConversation(SCRATCH_PROJECT_KEY, conversationId)?.origin
  if (origin?.kind !== 'squad') return null
  return roster.squad.familiars.find((f) => f.id === origin.familiar) ?? null
}

function hubJobFamiliar(roster: SquadRoster, conversationId: string): Familiar | null {
  const origin = getConversation(SCRATCH_PROJECT_KEY, conversationId)?.origin
  if (origin?.kind !== 'squad-job') return null
  return roster.squad.familiars.find((f) => f.id === origin.familiar) ?? null
}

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
   * The Familiar a Hub job's chat starts a job for. Only once the brief's own turn is over: what
   * follows is the owner talking in that chat, so the unattended run never starts work by itself.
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
          host.threadAboutYou(),
          (id) => spaces.find((e) => e.id === id)?.name ?? id,
          host.threadLibrary(familiar.id)
        )
      }
      if (!chatDbRouter.isHubChat(conversationId)) return null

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
    proposeEdit: ({ conversationId, input }) => {
      const familiar = threadFamiliar(roster, conversationId)
      if (!familiar) throw new Error("This chat isn't a Familiar's thread.")
      return host.threadProposeDocEdit(familiar.id, input)
    }
  })
  const askLines = new AskLineCoalescer((line) => broadcast(SQUAD_THREAD_LINE_CHANNEL, line))
  return {
    onJobState(job, from, before) {
      if (from === 'running' && job.state !== 'running') askLines.flushJob(job.id)
      const firstStart = from === 'queued' || before.startedAt === undefined
      const event = jobLineEvent(job.state, from, firstStart)
      if (!event) return
      const briefBody = event === 'done' && isHubJob(job) ? host.briefOf(job.id)?.body : undefined
      const note = jobLineNote(job, event, briefBody)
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

  handleIpc('squad:status', (): SquadFamiliarStatus[] => {
    const deps = get()
    return deps ? deps.host.statuses(deps.roster.squad.familiars) : []
  })

  handleIpc('squad:asks', (): SquadAskView[] => {
    const deps = get()
    return deps ? deps.host.askViews(deps.roster.squad.familiars) : []
  })

  handleIpc('squad:summary', async (): Promise<SquadSummary | null> => {
    const deps = get()
    return deps ? deps.host.summary(deps.roster.squad.familiars) : null
  })

  handleIpc('squad:pause', (_e, input: { familiar?: FamiliarId; paused: boolean }) => {
    const { host } = need()
    if (input.paused) host.pause(input.familiar)
    else host.resume(input.familiar)
  })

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
      .catch((err) =>
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'mirroring a reply to the chat app failed',
          data: { error: serializeError(err) }
        })
      )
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
