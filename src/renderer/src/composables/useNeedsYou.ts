/**
 * The Hub's Needs you list: every unresolved permission, question, or plan card and Familiar ask
 * across live spaces and background Hub/Familiar threads, oldest first. An item leaves when it is
 * resolved, not when seen. All items carry structured payloads so Queue mode and MidChatNeedsBar
 * can resolve them inline without switching spaces.
 */
import { computed, type ComputedRef } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { atHub } from '@renderer/composables/hubState'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { SpaceAttention } from '@renderer/composables/useSpacesStrip'
import { attentionLine } from '@renderer/utils/chatNotification'
import { agentBrandLabel } from '@shared/agentBrands'
import type { SquadAskView } from '@shared/familiar/squadThread'
import type { SpaceId } from '@shared/spaces'
import type { PermissionRequest } from '@shared/streamEvents'

/** What opening or answering an item acts on: its chat card, or a Familiar ask. */
export type NeedsYouTarget =
  | { kind: 'conversation'; conversationId: string; toolName: string }
  | { kind: 'squad'; ask: SquadAskView }

/** An answer the list offers inline. */
export type NeedsYouAction = 'allow' | 'deny' | 'answer' | 'approve' | 'reject'

/** Structured inline resolution kind for Queue mode and MidChatNeedsBar. */
export type NeedsYouInlineKind = 'permission' | 'question' | 'plan' | 'familiar-ask'

export interface NeedsYouQuestionOption {
  label: string
  description?: string
}

export interface NeedsYouQuestion {
  question: string
  header?: string
  multiSelect?: boolean
  options: NeedsYouQuestionOption[]
}

export interface NeedsYouItem extends SpaceAttention {
  /** The permission request's or ask's id, so a row keeps its identity. */
  id: string
  /** The registry id of the space it belongs to; empty for Hub-only or detached asks. */
  spaceId: string
  /** Structured inline kind driving Queue and MidChatNeedsBar controls. */
  inlineKind: NeedsYouInlineKind
  /** Short contextual action line for collapsed strips and nudges. */
  actionText: string
  /** Where it came from: the chat's title, or the Familiar's name. */
  context: string
  target: NeedsYouTarget
  /** Inline answers offered for this item. */
  actions: NeedsYouAction[]
  /** Live permission request payload for conversation blockers (permissions, questions, plans). */
  permissionRequest?: PermissionRequest
  /** Parsed questions for `AskUserQuestion` items. */
  questions?: NeedsYouQuestion[]
  /** Short extracted summary for `ExitPlanMode` items. */
  planSummary?: string
  /** Plan file path for `ExitPlanMode`, when present. */
  planFilePath?: string
  /** Raw shell command when a tool permission carries `toolInput.command`. */
  command?: string
  /** Familiar ask payload when `inlineKind === 'familiar-ask'`. */
  familiarAsk?: SquadAskView
}

const ACTION_MAX_CHARS = 72

function clipAction(text: string, max = ACTION_MAX_CHARS): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1).trimEnd()}…`
}

/** Parse structured `AskUserQuestion` items from `toolInput.questions`. */
export function parseNeedsYouQuestions(req: PermissionRequest): NeedsYouQuestion[] {
  const raw = req.toolInput.questions
  if (!Array.isArray(raw)) return []
  const out: NeedsYouQuestion[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const q = entry as Record<string, unknown>
    const question = typeof q.question === 'string' ? q.question.trim() : ''
    if (!question) continue
    const options: NeedsYouQuestionOption[] = Array.isArray(q.options)
      ? q.options
          .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object')
          .map((o) => ({
            label: typeof o.label === 'string' ? o.label : String(o.label ?? ''),
            ...(typeof o.description === 'string' && o.description.trim()
              ? { description: o.description.trim() }
              : {})
          }))
          .filter((o) => o.label.length > 0)
      : []
    out.push({
      question,
      ...(typeof q.header === 'string' && q.header.trim() ? { header: q.header.trim() } : {}),
      ...(q.multiSelect === true ? { multiSelect: true } : {}),
      options
    })
  }
  return out
}

/** Extract a concise first-line summary from an `ExitPlanMode` plan markdown payload. */
export function extractPlanSummary(req: PermissionRequest): string | undefined {
  const raw = typeof req.toolInput.plan === 'string' ? req.toolInput.plan : ''
  if (!raw.trim()) return undefined
  const firstLine = raw
    .split('\n')
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => line.length > 0)
  return firstLine ? clipAction(firstLine, 120) : undefined
}

/** Contextual action text shown in strips, Queue headers, and MidChatNeedsBar. */
export function buildNeedsYouActionText(
  req: PermissionRequest,
  agentName: string,
  parsedQuestions: readonly NeedsYouQuestion[],
  planSummary?: string,
  planFilePath?: string,
  command?: string
): string {
  if (req.toolName === 'AskUserQuestion') {
    const q = parsedQuestions[0]
    if (q?.question) return clipAction(q.question)
    if (q?.header) return clipAction(q.header)
    return `Answer ${agentName}'s question`
  }
  if (req.toolName === 'ExitPlanMode') {
    const file = planFilePath?.split('/').pop()
    if (file) return clipAction(`Review ${file} plan`)
    if (planSummary) return clipAction(`Review plan: ${planSummary}`)
    return 'Review plan'
  }
  if (req.policyDenied) return clipAction(`Blocked ${req.toolName}`)
  if (command) return clipAction(`Allow ${command}`)
  return clipAction(`Allow ${req.toolName}`)
}

/** A question card's first question, so the row reads as what is being asked. */
function firstQuestion(req: PermissionRequest): string | null {
  const questions = req.toolInput.questions as { question?: string }[] | undefined
  return questions?.[0]?.question?.trim() || null
}

const byAge = (a: NeedsYouItem, b: NeedsYouItem): number =>
  a.createdAt - b.createdAt || a.id.localeCompare(b.id)

/** Every live space's and background Hub/Familiar thread's pending cards. */
function useChatAttention(): ComputedRef<NeedsYouItem[]> {
  const chatStore = useChatStore()
  return computed(() => {
    const items: NeedsYouItem[] = []
    for (const convId of chatStore.conversationsNeedingInput) {
      const isHubConv = chatStore.inHub(convId)
      // The active center Hub conversation renders its own prompt right above its composer while
      // the Hub is on screen; background Hub and Familiar threads remain visible in Needs you.
      if (isHubConv && atHub.value && convId === chatStore.hubConversationId) continue
      const spaceId = isHubConv
        ? ''
        : (chatStore.spaceOfConversation(convId) ?? shownSpaceId.value ?? '')
      if (!isHubConv && !spaceId) continue
      const agent = chatStore.agentConfigFor(convId)
      const name = agent?.label ?? (agent?.brand ? agentBrandLabel(agent.brand) : 'Agent')
      const summary = chatStore.summaryOf(convId)
      const context =
        summary?.title ||
        (summary?.origin?.kind === 'squad' ? summary.origin.familiar : null) ||
        'Untitled chat'
      for (const req of chatStore.getPermissionsFor(convId)) {
        const isQuestion = req.toolName === 'AskUserQuestion'
        const isPlan = req.toolName === 'ExitPlanMode'
        const kind = isQuestion || isPlan ? 'ask_user' : 'permission'
        const inlineKind: NeedsYouInlineKind = isQuestion
          ? 'question'
          : isPlan
            ? 'plan'
            : 'permission'
        const questions = isQuestion ? parseNeedsYouQuestions(req) : undefined
        const planFilePath =
          isPlan && typeof req.toolInput.planFilePath === 'string'
            ? req.toolInput.planFilePath
            : undefined
        const planSummary = isPlan ? extractPlanSummary(req) : undefined
        const command =
          !isQuestion && !isPlan && typeof req.toolInput.command === 'string'
            ? req.toolInput.command
            : undefined
        const actions: NeedsYouAction[] = isQuestion
          ? ['answer']
          : isPlan
            ? ['approve', 'reject']
            : !req.policyDenied
              ? ['allow', 'deny']
              : []
        items.push({
          id: req.requestId,
          spaceId,
          kind,
          inlineKind,
          label: (isQuestion && firstQuestion(req)) || `${name} ${attentionLine(req.toolName)}`,
          actionText: buildNeedsYouActionText(
            req,
            name,
            questions ?? [],
            planSummary,
            planFilePath,
            command
          ),
          createdAt: req.receivedAt ?? 0,
          context,
          target: { kind: 'conversation', conversationId: convId, toolName: req.toolName },
          actions,
          permissionRequest: req,
          ...(questions ? { questions } : {}),
          ...(planSummary ? { planSummary } : {}),
          ...(planFilePath ? { planFilePath } : {}),
          ...(command ? { command } : {})
        })
      }
    }
    return items
  })
}

/**
 * The Familiars' open asks, listed for every space, live or not, so the Hub's count matches the
 * Familiar tiles'. Each is credited to its job's space (a route ask to its card's); an ask whose
 * job is gone is listed but credited nowhere.
 */
function useSquadAttention(): ComputedRef<NeedsYouItem[]> {
  const squad = useSquadStatusStore()
  squad.ensureLoaded()
  return computed(() =>
    squad.asks.map((ask) => ({
      id: ask.id,
      spaceId: ask.spaceId ?? '',
      kind: 'squad' as const,
      inlineKind: 'familiar-ask' as const,
      label: ask.label,
      actionText: clipAction(ask.label),
      createdAt: ask.createdAt,
      context: ask.familiar?.name ?? 'Routing',
      target: { kind: 'squad' as const, ask },
      // Each ask kind answers with its own buttons (HubSquadAsk).
      actions: [],
      familiarAsk: ask
    }))
  )
}

/**
 * Every live space's items, keyed by space, oldest first. A chat belongs to the space whose list
 * it was loaded from, or the shown space if not recorded yet. Hub-only chats have no spaceId so
 * they appear in `useNeedsYou()` without lighting an unrelated space tile.
 */
export function useNeedsYouBySpace(): ComputedRef<Map<SpaceId, NeedsYouItem[]>> {
  const chatAttention = useChatAttention()
  const squadAttention = useSquadAttention()
  return computed(() => {
    const bySpace = new Map<SpaceId, NeedsYouItem[]>()
    for (const item of [...chatAttention.value, ...squadAttention.value]) {
      if (!item.spaceId) continue
      const items = bySpace.get(item.spaceId) ?? []
      items.push(item)
      bySpace.set(item.spaceId, items)
    }
    for (const items of bySpace.values()) items.sort(byAge)
    return bySpace
  })
}

/** The Hub's list: every live space's items and Familiar asks in one, oldest first. */
export function useNeedsYou(): ComputedRef<NeedsYouItem[]> {
  const chatAttention = useChatAttention()
  const squadAttention = useSquadAttention()
  return computed(() => [...chatAttention.value, ...squadAttention.value].sort(byAge))
}
