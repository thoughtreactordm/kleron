import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useChatSend } from '@renderer/composables/useChatSend'
import { toolResumeText } from '@renderer/components/chat/permissionCard'
import { DISMISS_RESUME_TEXT, planQuestionDismiss } from '@renderer/components/chat/questionDismiss'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import type { PermissionDelivery } from '@shared/permissions'
import type { PermissionRequest } from '@shared/streamEvents'

export interface QuestionShape {
  question: string
  header?: string
  multiSelect?: boolean
  options: { label: string; description?: string }[]
}

export const APPROVE_PLAN_TEXT = 'Approved — proceed with the plan.'
export const REJECT_PLAN_TEXT = 'Rejected — please revise the plan. Do not execute yet.'
export const REJECT_PLAN_DENY_MESSAGE =
  'The user rejected this plan. Revise it and present an updated plan — do not execute yet.'

export function buildResumeQueuedMessage(text: string): QueuedChatMessage {
  return {
    id: crypto.randomUUID(),
    agentPrompt: text,
    text,
    displayContent: text,
    queuedAt: new Date().toISOString()
  }
}

/**
 * True when a conversation belongs to a live space other than the currently active visible space
 * (including any live space while the user is in the Hub). Updating permission mode for these must
 * stay non-sticky so resolving a background space never overwrites global `chat.permissionMode`.
 */
export function isBackgroundSpaceConversation(
  convId: string | null,
  spaceOfConv: string | null
): boolean {
  if (!convId || !spaceOfConv) return false
  if (atHub.value) return true
  return shownSpaceId.value !== null && spaceOfConv !== shownSpaceId.value
}

/** Build a readable markdown summary of the user's selections for a question set. */
export function buildQuestionAnswerSummary(
  questions: readonly QuestionShape[],
  selections: Record<number, string[]>,
  notes: Record<number, string>
): string {
  return questions
    .map((q, qi) => {
      const labels = selections[qi] ?? []
      const note = notes[qi]?.trim()
      const label = q.header || q.question
      const value = labels.length ? labels.join(', ') : (note ?? '')
      let line = `**${label}:** ${value}`
      // If options were picked AND a note added, surface the note on its own line.
      if (labels.length && note) line += `\n\n_${note}_`
      return line
    })
    .join('\n\n')
}

/**
 * The answers as a user turn, for when the agent's tool call has already been released. Unlike the
 * transcript echo it spells out each full question, since the model reads it cold and a bare
 * `Stack: Vue 3` header line is ambiguous out of context.
 */
export function buildQuestionResumePrompt(
  questions: readonly QuestionShape[],
  selections: Record<number, string[]>,
  notes: Record<number, string>
): string {
  const body = questions
    .map((q, qi) => {
      const labels = selections[qi] ?? []
      const note = notes[qi]?.trim()
      const value = labels.length ? labels.join(', ') : (note ?? '')
      const line = `**${q.question}**\n${value}`
      return labels.length && note ? `${line}\n\n_${note}_` : line
    })
    .join('\n\n')
  return `Answers to your questions:\n\n${body}`
}

export interface UseInlinePermissionResolveOptions {
  /** Force non-sticky mode updates (used by Hub SideChat and MidChatNeedsBar). */
  background?: boolean
  /** Override how a `'resume'` delivery replays its text (e.g. Chat.vue emits `@resume`). */
  onResume?: (convId: string, text: string) => void | Promise<void>
  /** Override how a `'lost'` delivery saves its draft (e.g. Chat.vue emits `@lost`). */
  onLost?: (convId: string, text: string) => void
}

/**
 * Shared inline resolution helper for `AskUserQuestion`, `ExitPlanMode`, and tool permissions
 * across Chat, Hub SideChat (Queue & Space Quick-Act), and MidChatNeedsBar.
 */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useInlinePermissionResolve(opts: UseInlinePermissionResolveOptions = {}) {
  const chatStore = useChatStore()

  function shouldStickPermissionMode(convId: string | null): boolean {
    if (opts.background) return false
    const spaceOfConv = convId ? (chatStore.spaceOfConversation?.(convId) ?? null) : null
    return !isBackgroundSpaceConversation(convId, spaceOfConv)
  }

  function applyPermissionMode(convId: string | null, mode: 'auto' | 'plan'): void {
    if (shouldStickPermissionMode(convId)) {
      chatStore.setPermissionModeFor(convId, mode)
    } else {
      chatStore.setPermissionModeFor(convId, mode, { sticky: false })
    }
  }

  async function resumeConversation(convId: string, text: string): Promise<void> {
    if (opts.onResume) {
      await opts.onResume(convId, text)
      return
    }
    if (!convId) return
    try {
      await useChatSend().sendOrQueue(convId, buildResumeQueuedMessage(text))
    } catch (err) {
      chatStore.setDraftFor(convId, text)
      notifyError({
        title: "Couldn't resume the agent",
        description: 'Your answer was saved in that chat’s composer so you can send it manually.',
        error: err
      })
    }
  }

  function handleLost(
    convId: string,
    text: string,
    notice?: { title: string; description: string }
  ): void {
    if (opts.onLost) {
      opts.onLost(convId, text)
    } else if (convId && text) {
      chatStore.setDraftFor(convId, text)
    }
    notifyError(
      notice ?? {
        title: "Your answer didn't reach the agent",
        description:
          "The agent's session has ended. Your answer is in the composer: send it to start the agent again."
      }
    )
  }

  async function approvePlan(
    convId: string | null,
    req: PermissionRequest
  ): Promise<PermissionDelivery> {
    const convKey = convId ?? ''
    const delivery = await chatStore.allowPermission(convKey, req.requestId)
    applyPermissionMode(convId, 'auto')
    if (delivery === 'resume') await resumeConversation(convKey, APPROVE_PLAN_TEXT)
    else if (delivery === 'lost') handleLost(convKey, APPROVE_PLAN_TEXT)
    else chatStore.recordPermissionDecision(convKey, APPROVE_PLAN_TEXT, 'approved')
    return delivery
  }

  async function rejectPlan(
    convId: string | null,
    req: PermissionRequest
  ): Promise<PermissionDelivery> {
    const convKey = convId ?? ''
    const delivery = await chatStore.denyPermission(
      convKey,
      req.requestId,
      REJECT_PLAN_DENY_MESSAGE
    )
    applyPermissionMode(convId, 'plan')
    if (delivery === 'resume') await resumeConversation(convKey, REJECT_PLAN_TEXT)
    else if (delivery === 'lost') handleLost(convKey, REJECT_PLAN_TEXT)
    else chatStore.recordPermissionDecision(convKey, REJECT_PLAN_TEXT, 'rejected')
    return delivery
  }

  async function submitQuestionAnswers(
    convId: string | null,
    req: PermissionRequest,
    questions: readonly QuestionShape[],
    selections: Record<number, string[]>,
    notes: Record<number, string>
  ): Promise<PermissionDelivery> {
    const convKey = convId ?? ''
    const answers: Record<string, string> = {}
    const annotations: Record<string, { notes?: string }> = {}
    questions.forEach((q, qi) => {
      const labels = selections[qi] ?? []
      const note = notes[qi]?.trim()
      answers[q.question] = labels.length ? labels.join(', ') : (note ?? '')
      if (note) annotations[q.question] = { notes: note }
    })
    const summary = buildQuestionAnswerSummary(questions, selections, notes)
    const resumeText = buildQuestionResumePrompt(questions, selections, notes)
    const delivery = await chatStore.answerQuestions(
      convKey,
      req.requestId,
      answers,
      Object.keys(annotations).length ? annotations : undefined
    )
    if (delivery === 'resume') {
      await resumeConversation(convKey, resumeText)
    } else if (delivery === 'lost') {
      handleLost(convKey, resumeText)
    } else {
      chatStore.recordPermissionDecision(convKey, summary)
    }
    return delivery
  }

  async function dismissQuestion(
    convId: string | null,
    req: PermissionRequest,
    questions: readonly QuestionShape[],
    selections: Record<number, string[]>,
    notes: Record<number, string>
  ): Promise<PermissionDelivery> {
    const convKey = convId ?? ''
    const plan = planQuestionDismiss([...questions], notes)
    if (plan.kind === 'answer') {
      const summary = buildQuestionAnswerSummary(questions, selections, notes)
      const resumeText = buildQuestionResumePrompt(questions, selections, notes)
      const delivery = await chatStore.answerQuestions(
        convKey,
        req.requestId,
        plan.answers,
        plan.annotations
      )
      if (delivery === 'resume') await resumeConversation(convKey, resumeText)
      else if (delivery === 'lost') handleLost(convKey, resumeText)
      else chatStore.recordPermissionDecision(convKey, summary)
      return delivery
    }
    const delivery = await chatStore.denyPermission(convKey, req.requestId, plan.message)
    if (delivery === 'resume') await resumeConversation(convKey, DISMISS_RESUME_TEXT)
    else if (delivery !== 'lost') {
      chatStore.recordPermissionDecision(convKey, 'Dismissed the question without answering.')
    }
    return delivery
  }

  async function decideTool(
    convId: string | null,
    req: PermissionRequest,
    allow: boolean,
    optionId?: string
  ): Promise<PermissionDelivery> {
    const convKey = convId ?? ''
    const delivery = optionId
      ? await chatStore.choosePermissionOption(convKey, req.requestId, optionId)
      : allow
        ? await chatStore.allowPermission(convKey, req.requestId)
        : await chatStore.denyPermission(convKey, req.requestId)
    if (delivery === 'resume') {
      await resumeConversation(convKey, toolResumeText(req.toolName, allow))
    } else if (delivery === 'lost' && !req.policyDenied) {
      // A policy card's agent already has its answer, so dismissing one always reads as lost.
      const replay = toolResumeText(req.toolName, allow)
      if (!opts.onLost && convKey) chatStore.setDraftFor(convKey, replay)
      notifyError({
        title: `Couldn't ${allow ? 'allow' : 'deny'} ${req.toolName}`,
        description: "The agent's session has ended. Send a message to start it again."
      })
    }
    return delivery
  }

  async function allowAlways(
    convId: string | null,
    req: PermissionRequest
  ): Promise<PermissionDelivery> {
    const convKey = convId ?? ''
    const delivery = await decideTool(convId, req, true)
    if (req.toolName.startsWith('kleron_') || chatStore.isHttpAgenticConv(convKey)) {
      chatStore.addAlwaysAllowTool(req.toolName)
    } else {
      applyPermissionMode(convId, 'auto')
    }
    return delivery
  }

  async function decideByRequestId(
    convId: string,
    requestId: string,
    toolName: string,
    allow: boolean
  ): Promise<PermissionDelivery> {
    const delivery = await chatStore.decidePermission(convId, requestId, allow)
    const replay = toolResumeText(toolName, allow)
    if (delivery === 'resume') {
      await resumeConversation(convId, replay)
    } else if (delivery === 'lost') {
      handleLost(convId, replay, {
        title: `Couldn't ${allow ? 'allow' : 'deny'} ${toolName}`,
        description: "The agent's session has ended. Your note was saved in its composer."
      })
    }
    return delivery
  }

  return {
    approvePlan,
    rejectPlan,
    submitQuestionAnswers,
    dismissQuestion,
    decideTool,
    allowAlways,
    decideByRequestId,
    resumeConversation,
    handleLost
  }
}
