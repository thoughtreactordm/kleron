// composables/useSquadJobChat.ts — a squad job's chat (WS37-13,
// spec-familiar-squad §4, U14–U17). A job chat is an ordinary space chat whose
// origin names the Familiar and the job. Chat.vue provides one of these for
// it; the job header, the job brief, the steer notes and the stuck ending
// inject it. Stop and Take over go to main, which owns the job.

import {
  computed,
  effectScope,
  inject,
  onScopeDispose,
  provide,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type InjectionKey,
  type Ref
} from 'vue'
import {
  OPEN_JOB_STATES,
  TAKE_OVER_STATES,
  type FamiliarId,
  type Job
} from '@shared/familiar/squad'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import { swallowTransient } from '@shared/errorStrategy'
import { useChatStore } from '@renderer/stores/chat'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWorktreesStore, worktreeOwnerFolder } from '@renderer/stores/worktrees'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import type { ChatMessage } from '@renderer/types'

/** The heading every job brief starts with (`jobBrief.ts`). */
const BRIEF_HEADING = '# Job brief'

/** Whether a user message is a job's brief: the prompt each attempt starts on (U16). */
export function isJobBrief(msg: Pick<ChatMessage, 'role' | 'content'>): boolean {
  return msg.role === 'user' && msg.content.trimStart().startsWith(BRIEF_HEADING)
}

export interface SquadJobChat {
  familiarId: FamiliarId
  jobId: string
  job: Ref<Job | null>
  /** The roster entry, for the name and the avatar; undefined while the roster loads. */
  familiar: ComputedRef<SquadRosterEntry | undefined>
  /** The Familiar's name, or its id until the roster loads. */
  name: ComputedRef<string>
  /** This chat is the job's current attempt: an earlier attempt's chat only shows where it was. */
  current: ComputedRef<boolean>
  /** The Familiar is working in this chat now: typing steers it (U15). */
  running: ComputedRef<boolean>
  canStop: ComputedRef<boolean>
  canTakeOver: ComputedRef<boolean>
  takenOver: ComputedRef<boolean>
  /** Whether a user message was sent to the Familiar (not to you, after Take over). */
  steered(msg: ChatMessage): boolean
  /** Throw with why; the callers report it. */
  stop(): Promise<void>
  takeOver(): Promise<void>
  retry(hint: string): Promise<void>
  moveToTodo(): Promise<void>
  openCard(): void
}

const KEY: InjectionKey<Readonly<Ref<SquadJobChat | null>>> = Symbol('squad-job-chat')

interface JobChatDeps {
  chat: ReturnType<typeof useChatStore>
  squad: ReturnType<typeof useSquadStatusStore>
  threads: ReturnType<typeof useSquadThreads>
  layout: ReturnType<typeof useLayoutStore>
  sidePanel: ReturnType<typeof useKanbanSidePanel>
  worktrees: ReturnType<typeof useWorktreesStore>
}

/**
 * Follow the job behind `convId`'s chat, and provide it to the chat's parts.
 * Null (and nothing followed) for a chat that isn't a job's. Call in setup.
 */
export function provideSquadJobChat(
  convId: Readonly<Ref<string | null>>
): Readonly<Ref<SquadJobChat | null>> {
  const deps: JobChatDeps = {
    chat: useChatStore(),
    squad: useSquadStatusStore(),
    threads: useSquadThreads(),
    layout: useLayoutStore(),
    sidePanel: useKanbanSidePanel(),
    worktrees: useWorktreesStore()
  }
  const origin = computed(() => {
    const o = deps.chat.summaryOf(convId.value)?.origin
    return o?.kind === 'squad-job' ? o : null
  })
  const api = shallowRef<SquadJobChat | null>(null)
  let unfollow: (() => void) | null = null
  watch(
    () => (origin.value ? `${origin.value.familiar}:${origin.value.jobId}` : ''),
    () => {
      unfollow?.()
      unfollow = null
      api.value = null
      const o = origin.value
      if (!o) return
      // Its own scope, so the job's watchers end with it.
      const scope = effectScope()
      const made = scope.run(() => followJob(deps, convId, o.familiar, o.jobId))!
      unfollow = () => {
        made.stop()
        scope.stop()
      }
      api.value = made.api
    },
    { immediate: true }
  )
  onScopeDispose(() => unfollow?.())
  provide(KEY, api)
  return api
}

/** The job chat around this component: its value is null outside one. */
export function useSquadJobChat(): Readonly<Ref<SquadJobChat | null>> {
  return inject(KEY, shallowRef(null))
}

function followJob(
  { chat, squad, threads, layout, sidePanel, worktrees }: JobChatDeps,
  convId: Readonly<Ref<string | null>>,
  familiarId: FamiliarId,
  jobId: string
): { api: SquadJobChat; stop: () => void } {
  const job = ref<Job | null>(null)

  let seq = 0
  async function refresh(): Promise<void> {
    const n = ++seq
    const next = await window.api.squadJob(jobId).catch(swallowTransient(null, 'job chat: job'))
    if (n === seq) job.value = next
  }
  void refresh()
  const off = window.api.onSquadChanged(() => void refresh())

  const familiar = computed(() => threads.entry(familiarId))
  const name = computed(() => familiar.value?.name ?? familiarId)
  const current = computed(() => !!job.value && job.value.chatId === convId.value)
  const running = computed(() => current.value && job.value?.state === 'running')
  const canStop = computed(
    () => current.value && !!job.value && OPEN_JOB_STATES.includes(job.value.state)
  )
  const canTakeOver = computed(
    () => current.value && !!job.value && TAKE_OVER_STATES.includes(job.value.state)
  )
  const takenOver = computed(() => job.value?.state === 'taken-over')

  function steered(msg: ChatMessage): boolean {
    if (msg.role !== 'user' || isJobBrief(msg) || !job.value) return false
    const ended = job.value.state === 'taken-over' ? job.value.endedAt : undefined
    return ended === undefined || Date.parse(msg.timestamp) < ended
  }

  async function act(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn()
    } finally {
      await refresh()
    }
  }

  // The chat works in the job's worktree. Main cut it, so the window holds no
  // record tying it to the chat, and the next message would cut a fresh one
  // beside it (U14). Adopt it for the chat whenever the record is missing: at
  // boot the worktrees store's hydrate from git can replace a record made
  // before it, so this re-adopts rather than binding once. Confirm with git
  // before adopting an unhydrated path so a deleted/discarded worktree is
  // never resurrected as a phantom record.
  const missingWorktrees = new Set<string>()
  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })

  function adoptJobWorktree(id: string, j: Job, worktree: string, wtId: string): void {
    const agent = chat.agentConfigFor(id)
    worktrees.adoptForConversation(
      {
        id: wtId,
        branch: j.branch,
        path: worktree,
        status: 'running',
        agentLabel: agent?.label ?? name.value,
        terminalId: `stream:${id}`,
        createdAt: new Date(j.startedAt ?? j.createdAt).toISOString()
      },
      id
    )
    // The next message's kickoff reads this binding first, then the record.
    if (!chat.getChatSessionFor(id).worktreePath) {
      chat.bindChatWorktree(wtId, worktree, agent?.id ?? '', id)
    }
  }

  let verifySeq = 0
  watch(
    () => {
      const id = convId.value
      const j = job.value
      if (!id || !j?.worktree || !(current.value || takenOver.value)) return null
      const adopted = worktrees.byConversationId(id).some((w) => w.path === j.worktree)
      if (adopted) return null
      const attemptKey = `${j.worktree}@${j.startedAt ?? j.createdAt}`
      if (missingWorktrees.has(attemptKey)) return null
      return { id, job: j, worktree: j.worktree, attemptKey }
    },
    (need) => {
      if (!need) return
      const { id, job: j, worktree, attemptKey } = need
      const wtId = worktree.split(/[\\/]/).pop()!
      if (worktrees.byId(wtId)) {
        adoptJobWorktree(id, j, worktree, wtId)
        return
      }
      const seq = ++verifySeq
      const folderPath = worktreeOwnerFolder({ path: worktree })
      void window.api
        .worktreeList(folderPath)
        .then((live) => {
          if (disposed || seq !== verifySeq || convId.value !== id || !live) return
          if (!live.some((w) => w.id === wtId || w.path === worktree)) {
            missingWorktrees.add(attemptKey)
            return
          }
          adoptJobWorktree(id, j, worktree, wtId)
        })
        .catch(swallowTransient(undefined, 'job chat: verify worktree'))
    },
    { immediate: true }
  )

  const api: SquadJobChat = {
    familiarId,
    jobId,
    job,
    familiar,
    name,
    current,
    running,
    canStop,
    canTakeOver,
    takenOver,
    steered,
    stop: () => act(() => squad.stopJob(jobId)),
    takeOver: () => act(() => squad.takeOver(jobId)),
    retry: (hint) => act(() => squad.retryJob(jobId, hint)),
    moveToTodo: () => act(() => squad.moveStuckToTodo(jobId)),
    openCard: () => {
      const cardId = job.value?.cardId
      if (!cardId) return
      layout.ensurePanel('kanban')
      sidePanel.openCard(cardId)
    }
  }

  return { api, stop: off }
}
