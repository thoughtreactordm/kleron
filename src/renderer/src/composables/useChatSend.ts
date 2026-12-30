import { computed, watch } from 'vue'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { useUsageStore } from '@renderer/stores/usage'
import { diagEvent } from '@renderer/diagnostics/install'
import { claimPinnedCardForChat } from '@renderer/utils/claimPinnedCard'
import { nameFiles } from '@renderer/utils/changedFiles'
import { notifyError, type NotifyErrorAction } from '@renderer/utils/notifyError'
import { historyBeforeCurrentTurn } from '@renderer/utils/conversationHistory'
import {
  countPriorTurns,
  fromAttributionOf,
  hasMessagesAfterWatermark,
  isAgentSwitchFrom,
  lastPriorAgentMessage,
  requestHandoffContext
} from '@renderer/utils/handoff'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import type { AgentBrand } from '@shared/adapters/types'
import type { AgentImageBlock } from '@shared/agentImages'
import type { HandoffDividerPart } from '@shared/chat'
import type { RewindTarget, StreamEvent } from '@shared/streamEvents'
import type { SessionStopReason } from '@shared/sessionStop'
import { errorMessage } from '@shared/errorStrategy'
import { continuePrompt, cutOffByUser } from '@shared/turnCutOff'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { IsolationFailedError, placementChangeNote, samePlace } from '@shared/chatPlacement'
import { buildEmulatedPlanPrompt, isHttpAgenticBrand } from '@shared/adapters'
import { AGENT_BRAND_LABELS } from '@shared/agentBrands'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'
import {
  adapterOf,
  forkSessionFor,
  resumeSessionFor,
  syncedMsgKey,
  usesStreamSession
} from './useAgentConfig'
import { useKickoff } from './useKickoff'
import { shownSpaceId } from './spaceScope'

/** Resolve with the first parser event of one of `types` for `terminalId`. */
export function waitForParserEvent(
  terminalId: string,
  types: string[],
  timeoutMs: number
): Promise<StreamEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      unsub()
      reject(new Error(`Timed out waiting for ${types.join('/')} on ${terminalId}`))
    }, timeoutMs)

    const unsub = window.api.onParserEvent((event) => {
      if (event.agentId === terminalId && types.includes(event.type)) {
        clearTimeout(timer)
        unsub()
        resolve(event)
      }
    })
  })
}

/** False when the turn ends with nothing said. A slow answer counts as one. */
async function waitForRewindAnswer(terminalId: string): Promise<boolean> {
  const first = await waitForParserEvent(
    terminalId,
    [...REWIND_ANSWERS, ...REWIND_FAILURES],
    REWIND_ANSWER_TIMEOUT_MS
  ).catch(() => null)
  return !first || REWIND_ANSWERS.includes(first.type)
}

/**
 * Stop a conversation's live session and wait for its closing event, so that
 * event cannot land on (and reap) the session started next.
 */
export async function endStreamSession(convId: string, reason: SessionStopReason): Promise<void> {
  const killDone = waitForParserEvent(`stream:${convId}`, ['agent:complete', 'agent:error'], 5_000)
  await window.api.claudeStreamEnd(convId, reason)
  await killDone.catch(() => {
    // No closing event within 5 s: the session was already gone, so there is nothing to wait for.
  })
}

/**
 * Pending handoff state owed to a conversation's session until a non-slash turn
 * carrying it is accepted (`sent === true`). Survives Stop-during-setup,
 * rejected sends, slash commands, and `/compact` (spec-mid-chat-agent-handoff §5).
 */
interface OwedHandoff {
  /** Watermark message id for `A -> B -> A` delta catch-up; omitted for full handoff. */
  sinceMessageId?: string
  /** True when resuming the same brand's session on another model (`AH5`). */
  nativeModelSwitch?: boolean
  /** True when switching to an HTTP-agentic brand that re-hydrates natively (`AH6`). */
  httpHydrate?: boolean
  /** Whether a `handoff-divider` row should be persisted when this handoff is delivered. */
  recordDivider?: boolean
  /** Prior-agent attribution snapshot for dividers that don't run `chatBuildHandoffContext`. */
  fromAgentLabel?: string
  fromBrand?: AgentBrand
}

const owedHandoff = new Map<string, OwedHandoff>()

/**
 * What a chat's agent still has to be told about its folder changing. Kept until
 * a message carrying it is accepted, so a Stop or a failed send can't lose it.
 */
const owedMoveNote = new Map<string, string>()

/**
 * Why a chat on this agent can't compact its context on request, or null when it can. The text is
 * a disabled control's tooltip.
 */
export function compactUnsupportedReason(agent: AgentConfig | null): string | null {
  if (!agent) return 'Pick an agent for this chat first.'
  if (adapterOf(agent)?.capabilities.manualCompact) return null
  const brand = AGENT_BRAND_LABELS[agent.brand ?? 'claude'] ?? agent.label
  return `${brand} can't compact its context on request.`
}

/** A command turn run in place of a prompt: `/compact [focus]`. */
interface CompactCommand {
  focus?: string
}

/** A retry of the chat's last turn, whose question is the `userMsgId` it is sent with. */
export interface RetriedTurn {
  /**
   * The agent has the message. Until this runs, the chat and its saved session are as they were; a
   * retry that fails throws, and one that is stopped returns without calling it.
   */
  onAccepted: () => Promise<void>
  /**
   * Ask in the agent's own session, cut off here, instead of sending it the history. Any failure
   * throws `RewindFailedError`, and the retry can go on without it.
   */
  rewind?: RewindTarget
  note?: string
}

/** A slash command must stay first in its message, so it goes without the note. */
export function withNote(note: string | undefined, prompt: string): string {
  return note && !prompt.trimStart().startsWith('/') ? `${note}\n\n${prompt}` : prompt
}

/** An agent whose answer is not the newest doesn't know what the later ones did to the files. */
function otherAnswersNote(messages: readonly ChatMessage[], messageId?: string): string {
  const at = messages.findIndex((m) => m.id === messageId)
  const answers = messages.slice(0, Math.max(at, 0)).findLast((m) => m.role === 'user')?.answers
  if (!answers?.otherFiles?.length || answers.shown === answers.total) return ''
  return `After your last answer, another attempt at the same question changed ${nameFiles(answers.otherFiles)}. Look at them first.`
}

export class RewindFailedError extends Error {}

/** The first of these after a rewound send says whether the cut session works. */
const REWIND_ANSWERS = [
  'agent:reasoning',
  'agent:thinking',
  'agent:tool-use',
  'agent:file-edit',
  'agent:shell-cmd',
  'agent:permission-request',
  'turn:waiting'
]
const REWIND_FAILURES = ['turn:end', 'agent:error', 'agent:complete']
const REWIND_ANSWER_TIMEOUT_MS = 20_000

export interface SendMessageOptions {
  /** Retry action for a failed agent start. Omitted, the error has no action. */
  onRetry?: () => void
  /**
   * Keep an already-running desktop session as-is instead of restarting it when
   * the caller's local composer state disagrees (used by Kleron Remote, which
   * has no agent/model/FAFO picker of its own).
   */
  preserveLiveSession?: boolean
}

/**
 * Send a message into a conversation by id. Nothing here reads the mounted Chat panel, so a queued
 * message can be sent for a chat that isn't on screen (see `useQueueDrain`). Composer concerns
 * stay in Chat.vue and arrive as a resolved target.
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useChatSend() {
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const { kickoff, resolvePlacement } = useKickoff()

  /**
   * Record the turn's git baseline, add and persist the user bubble, and kick
   * the agent off. `target` is null only for the welcome draft, which becomes
   * a conversation here.
   */
  async function sendMessage(
    target: string | null,
    queued: QueuedChatMessage,
    opts: SendMessageOptions = {}
  ): Promise<void> {
    if (target && chatStore.isReadOnlyFor(target)) {
      notifyError({
        title: 'Chat is read-only',
        description:
          'This conversation belongs to a closed project. Reopen that project or start a new chat here.'
      })
      return
    }
    chatStore.setLastSubmittedPromptFor(target, queued.text)
    // A dispatch is the user taking the thread forward — any pause set by a
    // manual Stop is spent.
    chatStore.setQueuePaused(target, false)

    // Capture git baseline per-message so diff cards show per-turn changes, not cumulative.
    // Git answers for the shown space, so a hidden space's chat (a Hub dispatch,
    // a queued send) or an isolated bug-diagnosis workspace takes no baseline
    // rather than another repo's.
    const home = target ? chatStore.spaceOfConversation(target) : null
    const isBugDiagnosis = target
      ? chatStore.summaryOf(target)?.origin?.kind === 'bug-diagnosis'
      : false
    const [msgBaselineSha, msgUntrackedBaseline] =
      isBugDiagnosis || (home && home !== shownSpaceId.value)
        ? [undefined, [] as string[]]
        : await Promise.all([
            window.api.gitHeadSha().catch(() => undefined as string | undefined),
            window.api.gitDiffNames('HEAD').catch(() => [] as string[])
          ])

    const userMsg: ChatMessage = {
      id: queued.id,
      role: 'user',
      content: queued.agentPrompt,
      displayContent: queued.displayContent,
      timestamp: new Date().toISOString(),
      parts: queued.parts,
      baselineSha: msgBaselineSha ?? undefined,
      untrackedBaseline: msgUntrackedBaseline
    }
    chatStore.addMessageTo(target, userMsg)

    const convId = target ?? (await chatStore.ensureConversation(queued.text))
    const persisted = await chatStore.persistMessage(convId, userMsg).catch((err) => {
      chatStore.reportPersistFailure('saving your message')(err)
      return false
    })
    if (persisted === false) return
    if (!queued.pinClaimHandled) {
      await claimPinnedCardForChat(convId, queued.parts)
    }
    // Name the chat from this message now, not after the first reply. Failures report nothing, so
    // the send never waits on it. A config without a brand is a Claude agent, as everywhere else
    // in the send path.
    const titleAgent = chatStore.agentConfigFor(convId)
    void chatStore.maybeAutoTitle(
      convId,
      queued.text,
      titleAgent ? (titleAgent.brand ?? 'claude') : undefined
    )

    const agent = chatStore.agentConfigFor(convId)
    if (!agent) return
    if (usesStreamSession(agent, settingsStore)) {
      if (await sendIntoCutSession(agent, queued, convId, opts.onRetry)) return
      await streamSessionKickoff(
        agent,
        queued.agentPrompt,
        queued.imageBlocks,
        convId,
        opts.onRetry,
        undefined,
        userMsg.id,
        undefined,
        opts.preserveLiveSession
      )
      return
    }
    const sendEffort = chatStore.effectiveEffortFor(convId)
    await kickoff({
      agent,
      prompt: withNote(
        otherAnswersNote(chatStore.getMessagesFor(convId), userMsg.id),
        queued.agentPrompt
      ),
      effort:
        agent.capability && sendEffort
          ? normalizeReasoningEffort(agent.capability, sendEffort)
          : sendEffort,
      fafo: chatStore.fafoFor(convId),
      userMsgId: userMsg.id
    })
  }

  /**
   * The first message after a rewind goes into Claude's own session, cut off where the chat now
   * ends. False when there is no such session, or it doesn't answer: then the history goes as text.
   */
  async function sendIntoCutSession(
    agent: AgentConfig,
    queued: QueuedChatMessage,
    convId: string,
    onRetry?: () => void
  ): Promise<boolean> {
    const session = chatStore.getChatSessionFor(convId)
    if ((agent.brand ?? 'claude') !== 'claude' || session.sessionIds?.claude) return false
    const { rewind } = chatStore.sessionCutBefore(convId, queued.id)
    if (!rewind || (await window.api.claudeStreamIsAlive(convId))) return false
    const before = { agentId: session.agentId, brand: session.brand }
    let accepted = false
    let failed: string | undefined
    chatStore.holdEvents(convId)
    try {
      await streamSessionKickoff(
        agent,
        queued.agentPrompt,
        queued.imageBlocks,
        convId,
        onRetry,
        undefined,
        queued.id,
        {
          rewind,
          onAccepted: async () => {
            accepted = true
            chatStore.noteRewound(convId, rewind)
          }
        }
      )
    } catch (error) {
      failed = errorMessage(error)
      if (await window.api.claudeStreamIsAlive(convId)) await endStreamSession(convId, 'superseded')
      chatStore.clearPersistentStream(convId)
      Object.assign(session, before)
    } finally {
      chatStore.releaseEvents(convId, accepted)
    }
    diagEvent('chat:rewind', failed ? 'sent with the history' : 'sent into the cut session', {
      conversationId: convId,
      route: failed ? 'history' : 'rewind',
      why: failed
    })
    return !failed
  }

  /**
   * First turn spawns the process; later turns write NDJSON to stdin. Reattaching to a dead
   * session (SIGINT, restart, idle timeout) tries --resume first. If that fails, the full user and
   * agent history is injected into the first prompt.
   */
  async function streamSessionKickoff(
    agent: AgentConfig,
    prompt: string,
    imageBlocks: AgentImageBlock[] | undefined,
    convId: string,
    onRetry?: () => void,
    compact?: CompactCommand,
    userMsgId?: string,
    retry?: RetriedTurn,
    preserveLiveSession = false
  ): Promise<void> {
    const terminalId = `stream:${convId}`
    const elsewhere = otherAnswersNote(chatStore.getMessagesFor(convId), userMsgId)
    let effectivePrompt = withNote(elsewhere, withNote(retry?.note, prompt))
    const effectiveBrand: AgentBrand = agent.brand ?? 'claude'
    const isHttp = isHttpAgenticBrand(agent.brand)
    const handoffEnabled = settingsStore.get('chat.handoff.enabled') !== false
    const isSlashCommand = !compact && /^\/[^\s/]+(?:\s|$)/.test(prompt.trim())

    // A live session keeps the brand, model and isolation mode it started with. Main knows what it
    // runs, so ask it; a session on another agent or FAFO mode is ended, and the start below runs
    // the new one. Runs before the placeholder, so the old closing event has no bubble to close.
    const fafo = chatStore.fafoFor(convId)
    const live = retry ? null : await window.api.claudeStreamGetAgent(convId).catch(() => null)
    const fafoChanged = live?.fafo !== undefined && live.fafo !== fafo
    const agentChanged =
      !!live && (live.brand !== effectiveBrand || live.model !== (agent.model?.trim() || undefined))
    // A remote start that is carrying a live session on keeps it: the phone asked
    // to join what the desk is running, not to replace it.
    if (!preserveLiveSession && (agentChanged || fafoChanged)) {
      await endStreamSession(convId, agentChanged ? 'model-switch' : 'fafo-change')
      chatStore.clearPersistentStream(convId)
    }

    // Show the generating placeholder up front, so the UI reflects activity during the slow
    // worktree-create and spawn below. Empty-content placeholders are excluded by the
    // prior-history checks, so they never affect the turn.
    const placeholderBrand = preserveLiveSession && live ? live.brand : agent.brand
    const placeholderModel =
      preserveLiveSession && live ? (live.model ?? agent.model ?? '') : (agent.model ?? '')
    const bubbleId = chatStore.startAgentMessage(
      terminalId,
      agent.label,
      agent.icon,
      placeholderModel,
      placeholderBrand
    )
    if (compact) chatStore.markCommandBubble(bubbleId)
    // Wake the brand's plan-usage poller: the HUD shows session/weekly windows
    // only for brands the user is actually chatting with.
    if (agent.brand) useUsageStore().recordActivity(agent.brand)

    const stopsBefore = chatStore.stopCountFor(convId)
    const stopped = (): boolean =>
      chatStore.stopCountFor(convId) !== stopsBefore && !chatStore.isStreamingFor(convId)
    let recordRetryPlacement: (() => void) | undefined
    const moveNoteBefore = owedMoveNote.get(convId)
    let retryAccepted = false

    try {
      let isAlive = await window.api.claudeStreamIsAlive(convId)
      if (retry) {
        // The live session holds the turn being retried. Its delegates run on until the retry is
        // accepted. Ended behind the open bubble, so Stop already works.
        if (isAlive) await endStreamSession(convId, 'superseded')
        if (stopped()) return
        chatStore.holdEvents(convId)
        isAlive = false
      }
      let pendingHandoff: OwedHandoff | undefined = owedHandoff.get(convId)
      let unresumedFreshSession = false

      if (!isAlive) {
        const effort = chatStore.effectiveEffortFor(convId)
        const session = chatStore.getChatSessionFor(convId)
        const messages = chatStore.getMessagesFor(convId)

        // Copied BEFORE resolving the worktree: creating a fresh one binds the
        // agent id into chatSession, and that must not change this turn's resume
        // decision below.
        const sessionBefore = { ...session }

        // Worktree-create and FAFO on the stream path: FAFO off creates or reuses an isolated
        // worktree; FAFO on runs on the live branch.
        const placement = await resolvePlacement({
          agent,
          conversationId: convId,
          terminalId,
          fafo
        })

        // The saved record, not a live session, says where the chat last ran: a
        // restart, an idle timeout or a lost worktree leaves no session to ask.
        const last = chatStore.placementFor(convId)
        const moved = !!last && !samePlace(last, placement)
        const fafoSwitched =
          fafoChanged || (moved && (last.reason === 'fafo') !== (placement.reason === 'fafo'))
        if (moved) owedMoveNote.set(convId, placementChangeNote(last, placement))
        // The user switching FAFO asks for a fresh session. Any other move keeps
        // the agent's own context, where resuming from a new folder is known to work.
        const rewind = retry?.rewind
        // The fork's instructions are the other mode's.
        if (rewind && fafoSwitched) throw new RewindFailedError('FAFO was switched')
        const canResume = !retry && !fafoSwitched && (!moved || effectiveBrand === 'claude')
        const resumeInfo =
          canResume && agent.supportsResume ? resumeSessionFor(sessionBefore, agent) : undefined
        const resumeSessionId = rewind?.sessionId ?? resumeInfo?.sessionId
        const nativeModelSwitch = resumeInfo?.nativeModelSwitch === true
        const forkSession = !!rewind || (!!resumeSessionId && forkSessionFor(sessionBefore, agent))

        // Genuine prior history only: the current turn's user message is already appended and must
        // not count, or a fresh thread would treat its own first message as a resumed session. A
        // compaction adds no message, so all of the thread is prior.
        const cutIdx = !compact && userMsgId ? messages.findIndex((m) => m.id === userMsgId) : -1
        const priorMessages = compact
          ? messages
          : cutIdx >= 0
            ? messages.slice(0, cutIdx)
            : historyBeforeCurrentTurn(messages)
        const hasHistory = priorMessages.some(
          (m) => (m.role === 'user' || m.role === 'agent') && !m.streaming && m.content.trim()
        )
        const prevAgent = lastPriorAgentMessage(priorMessages)
        const switchedAgent = isAgentSwitchFrom(prevAgent, agent) || agentChanged
        const fromAttr = fromAttributionOf(prevAgent, live?.brand)

        // Claude's start() confirms a resume before it returns. Don't wait for init here: the CLI
        // emits it only after the first user message, so that wait always timed out and replayed
        // the whole history into a session that already had it.
        const confirmsResume = effectiveBrand === 'claude'
        // Kiro's start() reports the session id it landed on, so that event says whether the
        // resume held. Muse ACP sessions share that start()-time loadSession. Other brands resume
        // inside their first turn, so waiting here always ran out the 30 s.
        const reportsSessionOnStart = agent.brand === 'kiro' || agent.brand === 'muse'
        const initPromise =
          resumeSessionId && hasHistory && reportsSessionOnStart
            ? waitForParserEvent(terminalId, ['agent:started', 'turn:start'], 30_000)
            : null
        // Awaited below, but not if start() throws first: without a handler
        // its 30 s timeout would then reject with nobody listening.
        initPromise?.catch(() => {
          // Handled where it is awaited below.
        })

        // Codex wants the normalized reasoning-effort token (`-c
        // model_reasoning_effort`); Claude takes the raw `--effort` level.
        const startEffort =
          agent.brand === 'openai' && agent.capability && effort
            ? normalizeReasoningEffort(agent.capability, effort)
            : effort

        const startOpts = {
          conversationId: convId,
          cwd: placement.cwd,
          placement: placement.reason,
          movedFrom: moved ? last.cwd : undefined,
          model: agent.model,
          effort: startEffort ?? undefined,
          resumeSessionId,
          forkSession,
          rewind,
          brand: agent.brand,
          agentLabel: agent.label,
          fafo,
          retryOfMessageId: retry && userMsgId
        }
        await window.api.claudeStreamStart(startOpts)

        // A Claude resume that didn't land (its session is gone) leaves nothing
        // alive: start fresh, and the history is injected below instead.
        let resumed = confirmsResume && !!resumeSessionId
        if (resumed && !(await window.api.claudeStreamIsAlive(convId))) {
          if (rewind) throw new RewindFailedError('the CLI did not open the session')
          resumed = false
          await window.api.claudeStreamStart({
            ...startOpts,
            resumeSessionId: undefined,
            forkSession: undefined
          })
        }
        // A lazily resuming brand is taken at its word unless start() already
        // found the session gone (Cursor checks its store).
        if (resumeSessionId && !confirmsResume && !reportsSessionOnStart) {
          resumed = !(await window.api.claudeStreamLostResume(convId))
        } else if (isHttp) {
          // An HTTP session rebuilds its history from the stored chat, from the latest checkpoint
          // on, unless that read failed.
          resumed = !(await window.api.claudeStreamLostResume(convId))
        }

        if (retry) recordRetryPlacement = () => chatStore.recordPlacement(convId, placement)
        else chatStore.recordPlacement(convId, placement)

        // Capture which brand and agent actually started this stream, on every path, not only
        // worktree creation. Then setClaudeSessionId files this turn's session id under the right
        // sessionIds slot even if the composer changes brand mid-stream. See ChatSession.brand in
        // chat.ts.
        session.agentId = agent.id
        session.brand = agent.brand

        chatStore.markPersistentStream(convId)
        chatStore.clearSessionEndState(convId)
        // Re-apply the conversation's permission mode (Plan/Auto) to the fresh
        // session before its first turn. Written to stdin ahead of the user message
        // below, so the CLI is in the right mode when the turn is processed.
        chatStore.syncPermissionMode(convId)

        if (initPromise) {
          try {
            const initEvent = await initPromise
            resumed = initEvent.sessionId === resumeSessionId
          } catch {
            resumed = false
          }
        }

        // Resolve the §5 handoff dispatch matrix for this freshly started session.
        const owed = pendingHandoff
        pendingHandoff = undefined
        if (hasHistory && !rewind) {
          if (!resumed) {
            unresumedFreshSession = true
            if (!switchedAgent || handoffEnabled) {
              pendingHandoff = {
                fromAgentLabel: fromAttr.fromAgentLabel,
                fromBrand: fromAttr.fromBrand,
                recordDivider: switchedAgent && handoffEnabled
              }
            }
          } else if (isHttp) {
            if (switchedAgent && handoffEnabled) {
              pendingHandoff = {
                httpHydrate: true,
                fromAgentLabel: fromAttr.fromAgentLabel,
                fromBrand: fromAttr.fromBrand,
                recordDivider: true
              }
            }
          } else if (nativeModelSwitch) {
            if (handoffEnabled) {
              const watermark = sessionBefore.sessionIds?.[syncedMsgKey(effectiveBrand)]
              const intervening = hasMessagesAfterWatermark(priorMessages, watermark)
              pendingHandoff = {
                ...(intervening && watermark ? { sinceMessageId: watermark } : {}),
                nativeModelSwitch: true,
                fromAgentLabel: fromAttr.fromAgentLabel,
                fromBrand: fromAttr.fromBrand,
                recordDivider: true
              }
            }
          } else if (switchedAgent && handoffEnabled) {
            const watermark = sessionBefore.sessionIds?.[syncedMsgKey(effectiveBrand)]
            pendingHandoff = {
              ...(watermark ? { sinceMessageId: watermark } : {}),
              fromAgentLabel: fromAttr.fromAgentLabel,
              fromBrand: fromAttr.fromBrand,
              recordDivider: true
            }
          } else if (owed && owed.fromAgentLabel !== agent.label) {
            // A command sent right after the switch deferred it, and that session has ended.
            pendingHandoff = owed
          }
        }

        if (!pendingHandoff) owedHandoff.delete(convId)

        // A Stop landed during setup (worktree, spawn, resume wait). It closed this turn's bubble
        // and found nothing to interrupt, so sending now would run a turn the user stopped. A
        // bubble closed by anything else is not a Stop, and that turn is still sent.
        if (stopped()) {
          if (pendingHandoff) owedHandoff.set(convId, pendingHandoff)
          return
        }
      }

      const needsFullUnresumedContext =
        unresumedFreshSession ||
        (!!pendingHandoff &&
          !pendingHandoff.sinceMessageId &&
          !pendingHandoff.nativeModelSwitch &&
          !pendingHandoff.httpHydrate)

      if (compact && needsFullUnresumedContext) {
        // The agent's own session is gone or brand new, so the one just started
        // holds none of the thread: there is nothing to compact. The next
        // message still owes it the handoff.
        if (pendingHandoff) owedHandoff.set(convId, pendingHandoff)
        chatStore.completeAgentMessage(terminalId, false, 'error')
        notifyError({
          title: "Couldn't compact context",
          description:
            "This chat's agent session couldn't be resumed, so it has no context to compact. Your next message starts a fresh session with the thread's history."
        })
        return
      }
      if (compact && pendingHandoff) {
        // Session IS resumed (e.g. A -> B -> A delta or native model switch):
        // keep the owed delta/divider queued for the next real user message.
        owedHandoff.set(convId, pendingHandoff)
      }

      let dividerToRecord: HandoffDividerPart | null = null
      if (pendingHandoff && !compact) {
        if (isSlashCommand) {
          // A command must stay first in its prompt; defer handoff until the next turn.
          owedHandoff.set(convId, pendingHandoff)
        } else if (pendingHandoff.httpHydrate) {
          // HTTP brands hydrate natively from chat.db (AH6) — record divider only.
          owedHandoff.set(convId, pendingHandoff)
          if (pendingHandoff.recordDivider) {
            const allMsgs = chatStore.getMessagesFor(convId)
            const cut = userMsgId ? allMsgs.findIndex((m) => m.id === userMsgId) : -1
            const priorMsgs = cut >= 0 ? allMsgs.slice(0, cut) : historyBeforeCurrentTurn(allMsgs)
            dividerToRecord = {
              type: 'handoff-divider',
              fromAgentLabel: pendingHandoff.fromAgentLabel ?? 'previous agent',
              ...(pendingHandoff.fromBrand && { fromBrand: pendingHandoff.fromBrand }),
              toAgentLabel: agent.label,
              toBrand: effectiveBrand,
              mode: 'verbatim',
              turnsIncluded: countPriorTurns(priorMsgs),
              estimatedTokens: 0
            }
          }
        } else if (pendingHandoff.nativeModelSwitch && !pendingHandoff.sinceMessageId) {
          // Same-brand model switch with `resumeAcrossModels: true` and no intervening brand.
          owedHandoff.set(convId, pendingHandoff)
          if (pendingHandoff.recordDivider) {
            dividerToRecord = {
              type: 'handoff-divider',
              fromAgentLabel: pendingHandoff.fromAgentLabel ?? 'previous agent',
              ...(pendingHandoff.fromBrand && { fromBrand: pendingHandoff.fromBrand }),
              toAgentLabel: agent.label,
              toBrand: effectiveBrand,
              mode: 'native-model-switch',
              turnsIncluded: 0,
              estimatedTokens: 0
            }
          }
        } else {
          // Full handoff (`sinceMessageId: undefined`), `A -> B -> A` delta catch-up,
          // or native model switch with an intervening brand delta.
          // Still owed until the send below is accepted: a Stop or rejected send
          // leaves a live session that the retry would not re-examine.
          owedHandoff.set(convId, pendingHandoff)
          const handoffResult = await requestHandoffContext({
            conversationId: convId,
            agent,
            sinceMessageId: pendingHandoff.sinceMessageId,
            excludeFromMessageId: userMsgId,
            onRetry,
            required: !!retry
          })
          // Stop landed while handoff synthesis was running.
          if (stopped()) return
          if (handoffResult?.prefix) {
            effectivePrompt = `${handoffResult.prefix}\n\n${effectivePrompt}`
            if (pendingHandoff.recordDivider) {
              const fromBrand = handoffResult.fromBrand ?? pendingHandoff.fromBrand
              dividerToRecord = {
                type: 'handoff-divider',
                fromAgentLabel:
                  handoffResult.fromAgentLabel ?? pendingHandoff.fromAgentLabel ?? 'previous agent',
                ...(fromBrand && { fromBrand }),
                toAgentLabel: agent.label,
                toBrand: effectiveBrand,
                mode: pendingHandoff.nativeModelSwitch ? 'native-model-switch' : handoffResult.mode,
                turnsIncluded: handoffResult.turnsIncluded,
                estimatedTokens: handoffResult.estimatedTokens,
                ...(handoffResult.usedCheckpoint && { usedCheckpoint: true }),
                payloadPreview: handoffResult.prefix,
                ...(handoffResult.degraded && { degraded: true })
              }
            }
          } else if (pendingHandoff.nativeModelSwitch && pendingHandoff.recordDivider) {
            dividerToRecord = {
              type: 'handoff-divider',
              fromAgentLabel: pendingHandoff.fromAgentLabel ?? 'previous agent',
              ...(pendingHandoff.fromBrand && { fromBrand: pendingHandoff.fromBrand }),
              toAgentLabel: agent.label,
              toBrand: effectiveBrand,
              mode: 'native-model-switch',
              turnsIncluded: 0,
              estimatedTokens: 0
            }
          }
        }
      }

      // Emulated plan mode (Codex): prepend the read-only planning discipline so the agent plans
      // and calls kleron_propose_plan instead of implementing. Claude's plan flow is CLI-native,
      // and HTTP-agentic brands inject it server-side, so they are skipped here to avoid
      // double-injection.
      const adapter = adapterOf(agent)
      const isNativeReview =
        adapter?.capabilities.nativeReview === true && /^\/review(?:\s|$)/.test(prompt.trim())
      if (
        !compact &&
        !isNativeReview &&
        !isHttp &&
        adapter?.capabilities.planFlow === 'emulated' &&
        settingsStore.get('agents.planFlow.enabled') &&
        chatStore.permissionModeFor(convId) === 'plan'
      ) {
        effectivePrompt = `${buildEmulatedPlanPrompt()}\n\n${effectivePrompt}`
      }

      if (compact) {
        const result = await window.api.chatCompact(convId, compact.focus)
        if (!result.ok) {
          chatStore.completeAgentMessage(terminalId, false, 'error')
          notifyError({
            title: "Couldn't compact context",
            description: `${result.error ?? 'The agent refused it.'} Try again when it's idle.`,
            actions: onRetry
              ? [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: onRetry }]
              : undefined
          })
        }
        return
      }

      // A slash command must stay first in its message: the note waits for the next one.
      const moveNote = prompt.trimStart().startsWith('/') ? undefined : owedMoveNote.get(convId)
      if (moveNote) effectivePrompt = `${moveNote}\n\n${effectivePrompt}`

      const answered = retry?.rewind && waitForRewindAnswer(terminalId)
      const sent = await window.api.claudeStreamSendUser(
        convId,
        effectivePrompt,
        imageBlocks,
        // Not again on a retry: a session drops a message whose id it already has.
        retry ? undefined : userMsgId
      )
      if (retry) {
        const works = !answered || !sent || (await answered)
        if (stopped()) return
        if (answered && !(sent && works)) {
          throw new RewindFailedError(sent ? 'the turn ended without an answer' : 'not sent')
        }
        if (!sent) throw new Error("The agent didn't take the message.")
        retryAccepted = true
        await retry.onAccepted()
        recordRetryPlacement?.()
      }
      if (sent) {
        if (!isSlashCommand) owedHandoff.delete(convId)
        if (moveNote) owedMoveNote.delete(convId)
        chatStore.markTurnAccepted(convId, effectiveBrand, userMsgId)
        if (dividerToRecord) {
          chatStore.recordHandoffDivider(convId, dividerToRecord, userMsgId)
        }
      }
      if (!sent) {
        chatStore.completeAgentMessage(terminalId, false, 'error')
        notifyError({
          title: 'Send failed',
          description:
            'Agent session rejected the message — it may still be processing the previous turn.'
        })
      }
    } catch (err) {
      if (retry) {
        // Dropped unsaved, so the old answer is still the chat's last one.
        chatStore.markCommandBubble(bubbleId)
        chatStore.completeAgentMessage(terminalId, false)
        throw err
      }
      // Worktree-create or process-spawn failed: clear the placeholder so it
      // doesn't hang as a perpetual spinner, and surface the error.
      chatStore.completeAgentMessage(terminalId, false, 'error')
      notifyError({
        title: 'Failed to start agent',
        error: err,
        actions: startFailureActions(convId, err, onRetry)
      })
    } finally {
      // The chat still runs where it did, so the agent has no move to be told about.
      if (retry && !retryAccepted) {
        if (moveNoteBefore) owedMoveNote.set(convId, moveNoteBefore)
        else owedMoveNote.delete(convId)
      }
    }
  }

  function startFailureActions(
    convId: string,
    err: unknown,
    onRetry?: () => void
  ): NotifyErrorAction[] | undefined {
    if (!onRetry) return undefined
    const actions = [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: onRetry }]
    // Running in the user's own checkout is their choice to make, not a fallback.
    if (err instanceof IsolationFailedError && chatStore.fafoAllowed) {
      actions.push({
        label: 'Run in my checkout',
        icon: 'i-tabler-bomb',
        onClick: () => {
          chatStore.setFafoFor(convId, true)
          onRetry()
        }
      })
    }
    return actions
  }

  /**
   * Send the next queued message for `convId`. A manual Stop pauses the queue so the backlog
   * doesn't undo the stop. `force` is the user asking directly (Resume), which outranks both the
   * auto-send preference and a pause.
   */
  async function drainQueue(convId: string, opts?: { force?: boolean }): Promise<void> {
    if (chatStore.isStreamingFor(convId)) return
    if (!opts?.force) {
      if (!settingsStore.get('chat.queue.autoSend')) return
      if (chatStore.isQueuePaused(convId)) return
      if (chatStore.queueBlockedFor(convId)) return
    }
    if (!chatStore.beginQueueDispatch(convId)) return
    try {
      const cutOff = chatStore.cutOffFor(convId)
      const next = chatStore.dequeueMessage(convId)
      if (!next) return
      await sendMessage(convId, withCutOffNotice(next, cutOff?.reason, convId))
    } finally {
      chatStore.endQueueDispatch(convId)
    }
  }

  /** A queued message goes in place of Kleron's own Continue, so it carries what that would say. */
  function withCutOffNotice(
    queued: QueuedChatMessage,
    reason: SessionStopReason | undefined,
    convId: string
  ): QueuedChatMessage {
    if (!reason || cutOffByUser(reason) || !chatStore.autoContinueFor(convId)) return queued
    if (queued.agentPrompt.trimStart().startsWith('/')) return queued
    const notice = continuePrompt(reason, useBackgroundTasksStore().delegateCounts(convId))
    return { ...queued, agentPrompt: `${notice}\n\n${queued.agentPrompt}` }
  }

  /**
   * Send `queued` into `convId` as if typed there, focused or not. A chat that is mid-turn, or
   * draining its queue, gets it queued instead, so the owner can still interrupt. With `onlyIf` it
   * goes now or not at all. Returns whether it was sent.
   */
  async function sendOrQueue(
    convId: string,
    queued: QueuedChatMessage,
    onlyIf?: () => boolean
  ): Promise<boolean> {
    await chatStore.hydrateConversation(convId)
    if (
      chatStore.isStreamingFor(convId) ||
      chatStore.awaitingReplyFor(convId) ||
      !chatStore.beginQueueDispatch(convId)
    ) {
      if (!onlyIf) chatStore.enqueueMessage(convId, queued)
      return false
    }
    try {
      if (onlyIf && !onlyIf()) return false
      await sendMessage(convId, queued)
      return true
    } finally {
      chatStore.endQueueDispatch(convId)
    }
  }

  /** Pick up a turn that was cut off, telling the agent why and what its delegates did since. */
  async function continueTurn(
    convId: string,
    reason: SessionStopReason,
    auto?: { attempt: number; onlyIf: () => boolean }
  ): Promise<boolean> {
    return sendOrQueue(
      convId,
      {
        id: crypto.randomUUID(),
        agentPrompt: continuePrompt(reason, useBackgroundTasksStore().delegateCounts(convId)),
        text: 'Continue',
        displayContent: 'Continue',
        ...(auto && { parts: [{ type: 'auto-continue', attempt: auto.attempt }] }),
        queuedAt: new Date().toISOString()
      },
      auto?.onlyIf
    )
  }

  /**
   * Compact a conversation's agent context now, with an optional focus for the summary. Resumes
   * the agent's session when it isn't running. The turn shows as a compaction divider; failures
   * report with a Retry.
   */
  async function compactConversation(convId: string, focus?: string): Promise<void> {
    const retry = (): void => {
      compactConversation(convId, focus).catch((err) =>
        notifyError({ title: "Couldn't compact context", error: err })
      )
    }
    const agent = chatStore.agentConfigFor(convId)
    const unsupported =
      compactUnsupportedReason(agent) ??
      (usesStreamSession(agent, settingsStore)
        ? null
        : "This agent doesn't keep a chat session to compact.")
    if (unsupported || !agent) {
      notifyError({ title: "Couldn't compact context", description: unsupported ?? undefined })
      return
    }
    if (chatStore.isReadOnlyFor(convId)) {
      notifyError({
        title: 'Chat is read-only',
        description: 'This conversation belongs to a closed project. Reopen that project first.'
      })
      return
    }
    if (
      chatStore.isStreamingFor(convId) ||
      chatStore.awaitingReplyFor(convId) ||
      !chatStore.beginQueueDispatch(convId)
    ) {
      notifyError({
        title: 'The agent is busy',
        description: 'Compact the context once this turn ends.'
      })
      return
    }
    try {
      await streamSessionKickoff(agent, '', undefined, convId, retry, {
        focus: focus?.trim() || undefined
      })
    } finally {
      chatStore.endQueueDispatch(convId)
    }
  }

  return {
    sendMessage,
    sendOrQueue,
    continueTurn,
    streamSessionKickoff,
    startFailureActions,
    drainQueue,
    compactConversation
  }
}

/**
 * Drains every conversation's queue when its turn ends, shown or not. Install once, from App.vue.
 * Level-triggered on purpose: a per-panel edge watcher missed turns that ended while their chat
 * was hidden. Reading the idle-with-a-queue set covers every way a turn can end.
 */
export function useQueueDrain(): void {
  const chatStore = useChatStore()
  const settingsStore = useSettingsStore()
  const { drainQueue } = useChatSend()

  const ready = computed(() => {
    if (!settingsStore.get('chat.queue.autoSend')) return []
    // The one-shot kickoff path still sends into the focused conversation, so
    // a one-shot agent's queue waits until its chat is focused.
    return chatStore
      .idleQueuedConversationIds()
      .filter(
        (id) =>
          usesStreamSession(chatStore.agentConfigFor(id), settingsStore) ||
          id === chatStore.currentConversationId
      )
  })

  watch(
    ready,
    (ids) => {
      for (const id of ids) {
        drainQueue(id).catch((err) =>
          notifyError({ title: 'Could not send a queued message', error: err })
        )
      }
    },
    { immediate: true }
  )
}
