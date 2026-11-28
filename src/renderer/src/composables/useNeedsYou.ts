/**
 * The Hub's Needs you list (spec-hub H7): every unresolved item that waits on
 * you, in every live space, oldest first. The masthead's "N need you" badge
 * counts the same list, and the strip's tiles, the logo and the Spaces menu
 * read it per space (`useNeedsYouBySpace`).
 *
 * The source is the stores: pending permission and question cards in each
 * live space's chats (the Kleron MCP's `kleron_ask_user` and plan reviews
 * arrive as those cards too), and the squad's open asks (spec-familiar-squad
 * R23; there is no separate Familiar inbox). An item leaves the list when its
 * card or ask is resolved, not when it is seen.
 *
 * Permission prompts and squad asks are answered right in the list (H36); a
 * question or a plan review opens its space, since it needs the thread.
 */
import { computed, type ComputedRef } from 'vue'
import { useChatStore } from '@renderer/stores/chat'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { SpaceAttention } from '@renderer/composables/useSpacesStrip'
import { attentionLine } from '@renderer/utils/chatNotification'
import { agentBrandLabel } from '@shared/agentBrands'
import type { SquadAskView } from '@shared/familiar/squadThread'
import type { SpaceId } from '@shared/spaces'
import type { PermissionRequest } from '@shared/streamEvents'

/** What opening or answering an item acts on: its chat card, or a squad ask. */
export type NeedsYouTarget =
  | { kind: 'conversation'; conversationId: string; toolName: string }
  | { kind: 'squad'; ask: SquadAskView }

/** An answer the list offers inline (H36). */
export type NeedsYouAction = 'allow' | 'deny'

export interface NeedsYouItem extends SpaceAttention {
  /** The permission request's or ask's id, so a row keeps its identity. */
  id: string
  /** The registry id of the space it belongs to; empty for a squad ask whose job is gone. */
  spaceId: string
  /** Where it came from: the chat's title, or the Familiar's name. */
  context: string
  target: NeedsYouTarget
  /** Inline answers; empty when the item must be answered in its space. */
  actions: NeedsYouAction[]
}

/** A question card's first question, so the row reads as what is being asked. */
function firstQuestion(req: PermissionRequest): string | null {
  const questions = req.toolInput.questions as { question?: string }[] | undefined
  return questions?.[0]?.question?.trim() || null
}

const byAge = (a: NeedsYouItem, b: NeedsYouItem): number => a.createdAt - b.createdAt

/** Every live space's pending permission and question cards. */
function useChatAttention(): ComputedRef<NeedsYouItem[]> {
  const chatStore = useChatStore()
  return computed(() => {
    const items: NeedsYouItem[] = []
    for (const convId of chatStore.conversationsNeedingInput) {
      if (chatStore.inHub(convId)) continue
      const spaceId = chatStore.spaceOfConversation(convId) ?? shownSpaceId.value
      if (!spaceId) continue
      const agent = chatStore.agentConfigFor(convId)
      const name = agent?.label ?? (agent?.brand ? agentBrandLabel(agent.brand) : 'Agent')
      const context = chatStore.summaryOf(convId)?.title || 'Untitled chat'
      for (const req of chatStore.getPermissionsFor(convId)) {
        const kind =
          req.toolName === 'AskUserQuestion' || req.toolName === 'ExitPlanMode'
            ? 'ask_user'
            : 'permission'
        items.push({
          id: req.requestId,
          spaceId,
          kind,
          label:
            (req.toolName === 'AskUserQuestion' && firstQuestion(req)) ||
            `${name} ${attentionLine(req.toolName)}`,
          createdAt: req.receivedAt ?? 0,
          context,
          target: { kind: 'conversation', conversationId: convId, toolName: req.toolName },
          // A card Kleron's policy already refused only has a dismiss, in its thread.
          actions: kind === 'permission' && !req.policyDenied ? ['allow', 'deny'] : []
        })
      }
    }
    return items
  })
}

/**
 * The squad's open asks (R23, U2), each credited to its job's space (a route
 * ask to its card's). An ask whose job is gone is listed but credited nowhere.
 * They are listed for every space, live or not, so the Hub's count matches
 * the Familiar tiles'.
 */
function useSquadAttention(): ComputedRef<NeedsYouItem[]> {
  const squad = useSquadStatusStore()
  squad.ensureLoaded()
  return computed(() =>
    squad.asks.map((ask) => ({
      id: ask.id,
      spaceId: ask.spaceId ?? '',
      kind: 'squad' as const,
      label: ask.label,
      createdAt: ask.createdAt,
      context: ask.familiar?.name ?? 'Routing',
      target: { kind: 'squad' as const, ask },
      // Each ask kind answers with its own buttons (HubSquadAsk).
      actions: []
    }))
  )
}

/**
 * Every live space's items, keyed by space, oldest first. A chat belongs to
 * the space whose list it was loaded from; one not recorded yet (a brand-new
 * thread) is the shown space's. Hub chats are left out: the Hub is on screen
 * whenever they are.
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

/** The Hub's list: every live space's items in one, oldest first. */
export function useNeedsYou(): ComputedRef<NeedsYouItem[]> {
  const chatAttention = useChatAttention()
  const squadAttention = useSquadAttention()
  return computed(() => [...chatAttention.value, ...squadAttention.value].sort(byAge))
}
