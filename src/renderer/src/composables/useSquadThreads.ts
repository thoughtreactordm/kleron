// Each Familiar's one ongoing Hub thread: a Hub chat with origin { kind: 'squad', familiar }. Main
// gives its turns the Familiar. The window owns its messages, so job lines land here as system
// rows, and a message for a Familiar with a running job steers that job.
import { computed, ref, watch, type Ref } from 'vue'
import { brandEfforts, clampEffort } from '@shared/agents/chatBounds'
import {
  HUB_JOB_SPACE,
  parseFamiliarAgent,
  type FamiliarId,
  type Job
} from '@shared/familiar/squad'
import {
  classifyActiveJobMessage,
  formatSteerAck,
  summarizeSteerReply
} from '@shared/familiar/squadFeed'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import {
  HUB_ADDRESS_SIGILS,
  SQUAD_THREAD_LINE_CHANNEL,
  THREAD_SUMMARY_HEADING,
  compactionTranscript,
  jobLine,
  parseAddress,
  planCompaction,
  type SquadDeliverRequest,
  type SquadJobLine,
  type SquadRosterEntry,
  type SquadRouteOutcome
} from '@shared/familiar/squadThread'
import { swallowTransient } from '@shared/errorStrategy'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { claimPinnedCardForChat } from '@renderer/utils/claimPinnedCard'
import { atHub } from './hubState'
import { shownSpaceId } from './spaceScope'
import { useAgentConfig } from './useAgentConfig'
import { useChatSend } from './useChatSend'
import { useCommandRegistry } from './useCommandRegistry'
import { pickDispatchAgent } from './useHubDispatch'
import { useHubSideChat } from './useHubSideChat'
import { useSpacesStrip } from './useSpacesStrip'

/**
 * Resolves a Familiar's Hub thread model and effort: Familiar override, then Squad default, then
 * `chat.defaultModel` (never `stickyComposerSelection`). Parses both catalog `AgentConfig.id` and
 * legacy `brand:model` / `brand` strings.
 */
export function resolveFamiliarThreadModel(
  available: readonly AgentConfig[],
  forBrand: (brand: string) => AgentConfig | null,
  familiar: Pick<SquadRosterEntry, 'agent' | 'effort'> | undefined,
  defaults: {
    defaultAgent: string
    defaultEffort: ReasoningEffort | null
    chatDefaultModel: string
  }
): { agentId?: string; effort: ReasoningEffort | null } {
  const candidates = [familiar?.agent, defaults.defaultAgent, defaults.chatDefaultModel]
  let resolvedAgent: AgentConfig | null = null
  for (const raw of candidates) {
    if (!raw?.trim()) continue
    const parsed = parseFamiliarAgent(raw)
    const picked = pickDispatchAgent(
      available,
      {
        ...(parsed.agentId ? { agentId: parsed.agentId } : {}),
        ...(parsed.brand ? { agent: parsed.brand } : {}),
        ...(parsed.model ? { model: parsed.model } : {})
      },
      forBrand
    )
    if ('agent' in picked && picked.agent) {
      resolvedAgent = picked.agent
      break
    }
  }
  const rawEffort =
    familiar?.effort !== undefined && familiar.effort !== null
      ? familiar.effort
      : defaults.defaultEffort
  const effort = resolvedAgent ? clampEffort(rawEffort, brandEfforts(resolvedAgent)) : rawEffort
  return { ...(resolvedAgent ? { agentId: resolvedAgent.id } : {}), effort }
}

const roster = ref<SquadRosterEntry[]>([])
/** Threads being created, so two lines at once don't make two threads. */
const creating = new Map<FamiliarId, Promise<string>>()
/** Threads compacting now, and ones whose loaded tail is stale after it. */
const compacting = new Set<string>()
const staleAfterCompaction = new Set<string>()
/**
 * Messages from the chat app whose turn's reply goes back there, by message id. The origin is per
 * turn: a later one sent from the Hub isn't here.
 */
const fromChatApp = new Map<string, { threadId: string; familiar: FamiliarId }>()
interface PendingSteer {
  threadId: string
  familiar: FamiliarId
  jobId: string
  spaceId: string
  chatId: string
  title: string
  modelLabel?: string
}
/** Forwarded steer message ids awaiting a concise reply relay from the child job chat. */
const pendingSteers = new Map<string, PendingSteer>()
const pendingSteerCount = ref(0)
let installed = false

function clearPendingSteersForJob(jobId: string): void {
  let changed = false
  for (const [id, entry] of pendingSteers) {
    if (entry.jobId === jobId) {
      pendingSteers.delete(id)
      changed = true
    }
  }
  if (changed) pendingSteerCount.value = pendingSteers.size
}

function activeJobContext(job: Job): string {
  const branch = job.branch ? ` on branch ${job.branch}` : ''
  return `[Active job right now]\nYou are currently running "${job.title}" in space "${job.spaceId}"${branch}. Answer the owner concisely here in the thread without interrupting that job.\n\n`
}

/** One line of plain text for a job line: the DB preview and full-text search read it. */
export function jobLineText(line: SquadJobLine, name: string): string {
  switch (line.event) {
    case 'started':
      return `${name} started: ${line.title}`
    case 'in-review':
      return line.prUrl
        ? `${name} opened a PR: ${line.title}`
        : `${name} moved to review: ${line.title}`
    case 'done':
      return `${name} finished: ${line.title}${line.note ? `\n\n${line.note}` : ''}`
    case 'stuck':
      return `${name} is stuck: ${line.title}${line.note ? ` (${line.note})` : ''}`
    case 'checks-failed':
      return `${name}: ${line.note ?? 'Checks failed'} — ${line.title}`
    case 'asked':
      return `${name} needs you: ${line.note ?? line.title}`
    case 'steered':
      return `You steered ${line.title}: ${line.note ?? ''}`
    case 'taken-over':
      return `You took over from ${name}: ${line.title}`
  }
}

function queuedFrom(text: string): QueuedChatMessage {
  return {
    id: crypto.randomUUID(),
    agentPrompt: text,
    text,
    displayContent: text,
    queuedAt: new Date().toISOString()
  }
}

/** Preserve pinned context and parts when forwarding an addressed message to a Familiar. */
export function forwardAddressedQueued(
  queued: QueuedChatMessage,
  strippedText: string
): QueuedChatMessage {
  const prefix =
    queued.text && queued.agentPrompt.endsWith(queued.text)
      ? queued.agentPrompt.slice(0, queued.agentPrompt.length - queued.text.length)
      : ''
  const agentPrompt = queued.text ? prefix + strippedText : queued.agentPrompt
  return {
    id: crypto.randomUUID(),
    agentPrompt,
    text: strippedText,
    displayContent: strippedText,
    ...(queued.imageBlocks ? { imageBlocks: queued.imageBlocks } : {}),
    ...(queued.parts ? { parts: queued.parts } : {}),
    queuedAt: queued.queuedAt
  }
}

export interface SquadThreadsApi {
  roster: Ref<SquadRosterEntry[]>
  nameOf(familiar: FamiliarId): string
  entry(familiar: FamiliarId): SquadRosterEntry | undefined
  familiarOfThread(convId: string | null): FamiliarId | null
  ensureThread(familiar: FamiliarId): Promise<string>
  deliver(
    text: string,
    familiar?: FamiliarId,
    by?: 'name' | 'sole' | 'jev',
    opts?: { fromChatApp?: boolean; queued?: QueuedChatMessage }
  ): Promise<SquadRouteOutcome>
  intercept(
    convKey: string | null,
    queued: QueuedChatMessage,
    opts?: { targetFamiliar?: FamiliarId | null }
  ): Promise<boolean>
  openThread(familiar: FamiliarId): Promise<void>
  openJobChat(spaceId: string, chatId: string): Promise<void>
  install(): void
}

export function useSquadThreads(): SquadThreadsApi {
  const chat = useChatStore()
  const settings = useSettingsStore()
  const layout = useLayoutStore()
  const strip = useSpacesStrip()
  // Send into a chat the way its own composer would, the same as typing in the job chat.
  const { sendOrQueue: sendAsTyped } = useChatSend()
  const { availableAgents, getAgentById, modelLabel } = useAgentConfig()

  /** Each Familiar's thread id, from the Hub's conversation list. */
  const threads = computed(() => {
    const map = new Map<FamiliarId, string>()
    for (const c of chat.hubConversations) {
      if (c.origin?.kind === 'squad' && !map.has(c.origin.familiar))
        map.set(c.origin.familiar, c.id)
    }
    return map
  })

  function entry(familiar: FamiliarId): SquadRosterEntry | undefined {
    return roster.value.find((f) => f.id === familiar)
  }

  function nameOf(familiar: FamiliarId): string {
    return entry(familiar)?.name ?? familiar
  }

  /** The Familiar whose thread a conversation is, or null. */
  function familiarOfThread(convId: string | null): FamiliarId | null {
    if (!convId) return null
    for (const [familiar, id] of threads.value) if (id === convId) return familiar
    return null
  }

  async function refreshRoster(): Promise<void> {
    roster.value = await window.api
      .squadRoster()
      .catch(swallowTransient([] as SquadRosterEntry[], 'squad threads: roster'))
  }

  /** The Familiar's thread, created the first time it's needed. */
  async function ensureThread(familiar: FamiliarId): Promise<string> {
    const known = threads.value.get(familiar)
    if (known) return known
    const inFlight = creating.get(familiar)
    if (inFlight) return inFlight
    const made = (async () => {
      const fam = entry(familiar)
      const { agentId, effort } = resolveFamiliarThreadModel(
        availableAgents.value,
        (b) => chat.agentForBrand(b as NonNullable<AgentConfig['brand']>),
        fam,
        {
          defaultAgent: settings.get('familiar.squad.defaultAgent'),
          defaultEffort: settings.get('familiar.squad.defaultEffort'),
          chatDefaultModel: settings.get('chat.defaultModel')
        }
      )
      return chat.createConversation(nameOf(familiar), {
        hub: true,
        origin: { kind: 'squad', familiar },
        fixedTitle: true,
        ...(agentId ? { agentId } : {}),
        effort
      })
    })()
    creating.set(familiar, made)
    try {
      return await made
    } finally {
      creating.delete(familiar)
    }
  }

  /** Append a message to a thread or chat, loading it first so its sort order is right. */
  async function append(convId: string, msg: ChatMessage): Promise<void> {
    await chat.hydrateConversation(convId)
    chat.addMessageTo(convId, msg)
    await chat.persistMessage(convId, msg)
  }

  function resolveJobModelLabel(raw: string | undefined): string | undefined {
    const trimmed = raw?.trim()
    if (!trimmed) return undefined
    return getAgentById(trimmed)?.label ?? modelLabel(trimmed) ?? trimmed
  }

  async function postLine(line: SquadJobLine): Promise<void> {
    if (
      line.event === 'done' ||
      line.event === 'in-review' ||
      line.event === 'stuck' ||
      line.event === 'taken-over'
    ) {
      clearPendingSteersForJob(line.jobId)
    }
    const resolvedModel = resolveJobModelLabel(line.model)
    const persistedLine: SquadJobLine =
      resolvedModel && resolvedModel !== line.model ? { ...line, model: resolvedModel } : line
    const threadId = await ensureThread(persistedLine.familiar)
    await append(threadId, {
      id: crypto.randomUUID(),
      role: 'system',
      content: jobLineText(persistedLine, nameOf(persistedLine.familiar)),
      timestamp: new Date(persistedLine.at).toISOString(),
      parts: [{ type: 'squad-job-line', line: persistedLine }]
    })
    void maybeCompact(threadId)
  }

  async function runningJob(familiar: FamiliarId): Promise<Job | null> {
    const jobs = await window.api
      .squadJobs(familiar)
      .catch(swallowTransient([] as Job[], 'squad threads: jobs'))
    return jobs.find((j) => j.state === 'running' && j.chatId) ?? null
  }

  /** What changed in the thread since the Familiar last spoke: its job lines and reactions, as context. */
  function linesSinceReply(threadId: string): string {
    const messages = chat.getMessagesFor(threadId)
    const lines: string[] = []
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      const reaction = m.parts?.find((p) => p.type === 'squad-reaction')
      if (reaction && reaction.type === 'squad-reaction') {
        const label = reaction.reaction === 'up' ? 'thumbs-up' : 'thumbs-down'
        const preview = m.content.trim().slice(0, 100)
        lines.unshift(`- User reacted (${label}) to: "${preview}"`)
      }
      if (m.role === 'agent') break
      if (m.role === 'system' && m.parts?.some((p) => p.type === 'squad-job-line')) {
        lines.unshift(`- ${m.content}`)
      }
    }
    return lines.length ? `[Updates since your last reply]\n${lines.join('\n')}\n\n` : ''
  }

  /**
   * Your message to a Familiar's thread. While a job runs, quick conversational questions answer
   * directly in the thread with active-job context; directives/steers forward to the job chat,
   * post a grounded in-thread acknowledgment linked to the job, and relay the job's reply back.
   */
  async function sendToThread(
    familiar: FamiliarId,
    threadId: string,
    queued: QueuedChatMessage
  ): Promise<{ steered?: { jobId: string; spaceId: string; chatId: string; title: string } }> {
    const job = await runningJob(familiar)
    if (job?.chatId) {
      if (classifyActiveJobMessage(queued) === 'question') {
        await chat.hydrateConversation(threadId)
        const context = linesSinceReply(threadId) + activeJobContext(job)
        await sendAsTyped(threadId, { ...queued, agentPrompt: context + queued.agentPrompt })
        return {}
      }
      await append(threadId, {
        id: queued.id,
        role: 'user',
        content: queued.agentPrompt,
        displayContent: queued.displayContent,
        timestamp: new Date().toISOString(),
        parts: queued.parts
      })
      if (!queued.pinClaimHandled) {
        await claimPinnedCardForChat(job.chatId, queued.parts, {
          assigneeLabel: nameOf(familiar)
        })
      }
      const forwardedId = crypto.randomUUID()
      const jobStreaming = chat.isStreamingFor(job.chatId)
      await sendAsTyped(job.chatId, { ...queued, id: forwardedId, pinClaimHandled: true })
      await postLine(jobLine(job, 'steered', { note: queued.text }))
      const ackModel = resolveJobModelLabel(job.agentId ?? job.agent)
      const ackText = formatSteerAck(job.title, jobStreaming)
      await append(threadId, {
        id: crypto.randomUUID(),
        role: 'agent',
        content: ackText,
        timestamp: new Date().toISOString(),
        ...(ackModel ? { agentLabel: ackModel } : {}),
        parts: [
          { type: 'text', text: ackText },
          {
            type: 'squad-job-link',
            jobId: job.id,
            spaceId: job.spaceId,
            chatId: job.chatId,
            title: job.title
          }
        ]
      })
      pendingSteers.set(forwardedId, {
        threadId,
        familiar,
        jobId: job.id,
        spaceId: job.spaceId,
        chatId: job.chatId,
        title: job.title,
        ...(ackModel ? { modelLabel: ackModel } : {})
      })
      pendingSteerCount.value = pendingSteers.size
      return {
        steered: { jobId: job.id, spaceId: job.spaceId, chatId: job.chatId, title: job.title }
      }
    }
    await chat.hydrateConversation(threadId)
    const context = linesSinceReply(threadId)
    await sendAsTyped(
      threadId,
      context ? { ...queued, agentPrompt: context + queued.agentPrompt } : queued
    )
    return {}
  }

  /** A message for the squad: to the Familiar named, else to whoever Jev routes it to. */
  async function deliver(
    text: string,
    familiar?: FamiliarId,
    by: 'name' | 'sole' | 'jev' = 'name',
    opts: { fromChatApp?: boolean; queued?: QueuedChatMessage } = {}
  ): Promise<SquadRouteOutcome> {
    let to = familiar
    let how = by
    if (!to) {
      const route = await window.api.squadRouteMessage(text)
      if ('error' in route) return { error: route.error }
      if ('options' in route) return { options: route.options }
      to = route.familiar
      how = route.by
    }
    const threadId = await ensureThread(to)
    const queued = opts.queued ?? queuedFrom(text)
    // A steer's answer is the job's, in its chat: the chat app was told where it went.
    if (opts.fromChatApp) fromChatApp.set(queued.id, { threadId, familiar: to })
    const { steered } = await sendToThread(to, threadId, queued)
    if (steered) fromChatApp.delete(queued.id)
    return {
      familiar: to,
      by: how,
      threadId,
      messageId: queued.id,
      ...(steered ? { steered } : {})
    }
  }

  /**
   * The composer's hook, ahead of its own send. True when handled. A message in a thread whose
   * Familiar has a running job steers it; `!name …`, `@name …`, or an explicit dropdown target in
   * a Hub chat goes to that Familiar, leaving a route card where you typed it.
   */
  async function intercept(
    convKey: string | null,
    queued: QueuedChatMessage,
    opts?: { targetFamiliar?: FamiliarId | null }
  ): Promise<boolean> {
    const inHubChat = convKey ? chat.inHub(convKey) : atHub.value
    const trimmed = queued.text.trimStart()
    // The list may not have loaded yet when you send the first !name / @name or pick from dropdown.
    if (
      inHubChat &&
      (trimmed.startsWith('!') || trimmed.startsWith('@') || opts?.targetFamiliar) &&
      !roster.value.length
    ) {
      await refreshRoster()
    }
    const activeRoster = roster.value.filter((f) => f.on)
    let addressed = inHubChat ? parseAddress(queued.text, activeRoster, HUB_ADDRESS_SIGILS) : null
    if (!addressed && inHubChat && opts?.targetFamiliar) {
      const targetEntry = activeRoster.find((f) => f.id === opts.targetFamiliar)
      const body = queued.text.trim()
      if (targetEntry && (body || queued.agentPrompt.trim())) {
        addressed = {
          familiar: targetEntry.id,
          text: body || 'Review the attached context.'
        }
      }
    }
    const threadOf = familiarOfThread(convKey)
    // In a Familiar's own thread, `!` itself is just a message to it; `!another` goes there.
    if (threadOf && convKey && (!addressed || addressed.familiar === threadOf)) {
      const job = await runningJob(threadOf)
      if (!job) {
        const context = linesSinceReply(convKey)
        if (context) queued.agentPrompt = context + queued.agentPrompt
        return false
      }
      if (classifyActiveJobMessage(queued) === 'question') {
        const context = linesSinceReply(convKey) + activeJobContext(job)
        queued.agentPrompt = context + queued.agentPrompt
        return false
      }
      await sendToThread(threadOf, convKey, queued)
      return true
    }
    if (!addressed) return false
    const target = convKey ?? (await chat.ensureConversation(queued.text || addressed.text))
    await append(target, {
      id: queued.id,
      role: 'user',
      content: queued.agentPrompt,
      displayContent: queued.displayContent,
      timestamp: new Date().toISOString(),
      parts: queued.parts
    })
    const outcome = await deliver(addressed.text, addressed.familiar, 'name', {
      queued: forwardAddressedQueued(queued, addressed.text)
    }).catch((err): SquadRouteOutcome => ({
      error: err instanceof Error ? err.message : String(err)
    }))
    await append(target, {
      id: crypto.randomUUID(),
      role: 'system',
      content: `Sent to ${nameOf(addressed.familiar)}: ${addressed.text}`,
      timestamp: new Date().toISOString(),
      parts: [{ type: 'squad-route', text: addressed.text, outcome }]
    })
    return true
  }

  /** Show a Familiar's thread in HubSideChat without hijacking the center Hub chat. */
  async function openThread(familiar: FamiliarId): Promise<void> {
    try {
      const id = await ensureThread(familiar)
      useHubSideChat().openFamiliar(familiar, id)
    } catch (err) {
      notifyError({ title: `Couldn't open ${nameOf(familiar)}'s thread`, error: err })
    }
  }

  /** Switch to the job's space and focus its chat there; a Hub job's chat opens in the Hub. */
  async function openJobChat(spaceId: string, chatId: string): Promise<void> {
    try {
      if (spaceId === HUB_JOB_SPACE) {
        if (!atHub.value) strip.goHub()
        await chat.switchConversation(chatId)
        return
      }
      // enterSpace reports its own failures and guarantees the target space's
      // layout grid is active and restored before resolving true.
      if (!(await strip.enterSpace(spaceId))) return
      if (shownSpaceId.value !== spaceId) return
      await layout.openConversationPanel(chatId, { spaceId })
    } catch (err) {
      notifyError({ title: "Couldn't open the job chat", error: err })
    }
  }

  /** Fold the thread's older talk into a summary once it's past the budget. */
  async function maybeCompact(threadId: string): Promise<void> {
    if (compacting.has(threadId) || chat.isStreamingFor(threadId)) return
    const familiar = familiarOfThread(threadId)
    if (!familiar) return
    compacting.add(threadId)
    try {
      // A turn's reply is saved after it stops streaming: read the thread once it has landed.
      await chat.settleWritesFor(threadId)
      if (chat.isStreamingFor(threadId)) return
      const all = await window.api.chatGetMessages(threadId)
      const fold = planCompaction(all, settings.get('familiar.squad.threadTokenBudget'))
      if (!fold) return
      const name = nameOf(familiar)
      const summary =
        (await window.api
          .squadSummarizeThread({ name, transcript: compactionTranscript(fold, name) })
          .catch(swallowTransient(null, 'squad threads: summary'))) ?? plainDigest(fold)
      await window.api.squadCompactThread({
        conversationId: threadId,
        foldIds: fold.map((m) => m.id),
        summary: {
          id: crypto.randomUUID(),
          role: 'agent',
          content: `${THREAD_SUMMARY_HEADING}\n\n${summary}`,
          timestamp: fold[0].timestamp,
          agentLabel: name
        }
      })
      staleAfterCompaction.add(threadId)
      await reloadIfStale(threadId)
    } catch (err) {
      // Retried on the next append; the thread just stays long meanwhile.
      console.warn('[squad] compacting a thread failed:', err)
    } finally {
      compacting.delete(threadId)
    }
  }

  /**
   * Post a finished turn's reply to the chat app when the message that started it came from there.
   * A turn that ended without words isn't mirrored.
   */
  function mirrorReplies(threadId: string): void {
    const messages = chat.getMessagesFor(threadId)
    for (const [messageId, origin] of fromChatApp) {
      if (origin.threadId !== threadId) continue
      const at = messages.findIndex((m) => m.id === messageId)
      // Still queued behind another turn.
      if (at === -1) continue
      const after = messages.slice(at + 1)
      const next = after.findIndex((m) => m.role === 'user')
      const turn = next === -1 ? after : after.slice(0, next)
      if (turn.some((m) => m.streaming)) continue
      const text = turn
        .filter((m) => m.role === 'agent' && m.content.trim())
        .map((m) => m.content.trim())
        .join('\n\n')
      if (!text && next === -1) continue
      fromChatApp.delete(messageId)
      if (text) window.api.squadMirrorReply({ familiar: origin.familiar, text })
    }
  }

  async function relaySteerReplies(jobChatId: string): Promise<void> {
    const messages = chat.getMessagesFor(jobChatId)
    for (const [forwardedId, pending] of [...pendingSteers.entries()]) {
      if (pending.chatId !== jobChatId) continue
      const at = messages.findIndex((m) => m.id === forwardedId)
      if (at === -1) continue
      const after = messages.slice(at + 1)
      const nextUser = after.findIndex((m) => m.role === 'user')
      const turn = nextUser === -1 ? after : after.slice(0, nextUser)
      if (turn.some((m) => m.streaming)) continue
      const raw = turn
        .filter((m) => m.role === 'agent' && m.content.trim())
        .map((m) => m.content.trim())
        .join('\n\n')
      if (!raw && nextUser === -1) continue
      pendingSteers.delete(forwardedId)
      pendingSteerCount.value = pendingSteers.size
      const { text } = summarizeSteerReply(raw)
      if (!text) continue
      await append(pending.threadId, {
        id: crypto.randomUUID(),
        role: 'agent',
        content: text,
        timestamp: new Date().toISOString(),
        ...(pending.modelLabel ? { agentLabel: pending.modelLabel } : {}),
        parts: [
          { type: 'text', text },
          {
            type: 'squad-job-link',
            jobId: pending.jobId,
            spaceId: pending.spaceId,
            chatId: pending.chatId,
            title: pending.title
          }
        ]
      })
      void maybeCompact(pending.threadId)
    }
  }

  async function reloadIfStale(threadId: string): Promise<void> {
    if (!staleAfterCompaction.has(threadId) || chat.isStreamingFor(threadId)) return
    staleAfterCompaction.delete(threadId)
    await chat.reloadMessagesFor(threadId)
  }

  /** Answer main once: job lines, `kleron_squad_message`, the roster, and compaction on a turn's end. */
  function install(): void {
    if (installed) return
    installed = true
    void refreshRoster()
    let rosterTimer: ReturnType<typeof setTimeout> | null = null
    window.api.onSquadChanged(() => {
      if (rosterTimer) clearTimeout(rosterTimer)
      rosterTimer = setTimeout(() => void refreshRoster(), 300)
    })
    window.api.onSquadThreadLine((line) => {
      postLine(line).catch((err) => console.warn(`[squad] ${SQUAD_THREAD_LINE_CHANNEL}:`, err))
    })
    window.api.onSquadDeliver((request: SquadDeliverRequest) => {
      deliver(request.text, request.familiar, request.familiar ? 'name' : 'jev', {
        fromChatApp: request.fromChatApp
      })
        .catch((err): SquadRouteOutcome => ({
          error: err instanceof Error ? err.message : String(err)
        }))
        .then((outcome) => window.api.squadDeliverReply({ requestId: request.requestId, outcome }))
    })
    // Open <name>'s Thread in the palette, for each Familiar switched on.
    const { registerCommand, unregisterCommand } = useCommandRegistry()
    let commands = new Set<string>()
    watch(
      () => roster.value.filter((f) => f.on).map((f) => ({ id: f.id, name: f.name })),
      (on) => {
        for (const id of commands) unregisterCommand(id)
        commands = new Set()
        for (const f of on) {
          const id = `squad.thread.${f.id}`
          commands.add(id)
          registerCommand(
            {
              id,
              label: `Open ${f.name}'s Thread`,
              category: 'Agent',
              icon: 'i-tabler-paw'
            },
            () => void openThread(f.id)
          )
        }
      },
      { immediate: true }
    )
    // A thread's turn just ended: its reply may go to the chat app, and it may be
    // past the budget, or stale from a compaction (mirrored first, before a fold).
    watch(
      () => [...threads.value.values()].filter((id) => !chat.isStreamingFor(id)),
      (idle, before) => {
        for (const id of idle) {
          if (before?.includes(id)) continue
          mirrorReplies(id)
          void reloadIfStale(id).then(() => maybeCompact(id))
        }
      }
    )
    // Relay concise textual replies from steered job chats back into the Familiar's thread
    // once the job chat's turn settles.
    watch(
      () => {
        void pendingSteerCount.value
        const watchedChatIds = [...new Set([...pendingSteers.values()].map((s) => s.chatId))]
        return watchedChatIds.map((id) => ({
          id,
          idle: !chat.isStreamingFor(id),
          count: chat.getMessagesFor(id).length
        }))
      },
      (states) => {
        for (const s of states) {
          if (s.idle) {
            relaySteerReplies(s.id).catch((err) =>
              console.warn('[squad] relaying steered reply failed:', err)
            )
          }
        }
      },
      { deep: true }
    )
  }

  return {
    roster,
    nameOf,
    entry,
    familiarOfThread,
    ensureThread,
    deliver,
    intercept,
    openThread,
    openJobChat,
    install
  }
}

/** A summary without a model: what you said, one line each, so the thread stays bounded. */
function plainDigest(fold: readonly { role: string; content: string }[]): string {
  const asks = fold
    .filter((m) => m.role === 'user' && m.content.trim())
    .map((m) => `- You said: ${m.content.trim().split('\n')[0].slice(0, 160)}`)
  return asks.slice(-12).join('\n') || '- Earlier messages were folded.'
}
