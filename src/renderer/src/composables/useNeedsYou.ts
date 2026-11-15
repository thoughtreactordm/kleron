/**
 * The Hub's Needs you list (spec-hub H7): every unresolved item that waits on
 * you, oldest first. The masthead's "N need you" badge counts the same list.
 *
 * The source is the stores: pending permission and question cards in the
 * space's chats (the Kleron MCP's `kleron_ask_user` and plan reviews arrive as
 * those cards too), and pending Familiar approvals on runs in its folders. An
 * item leaves the list when its card or approval is resolved, not when it is
 * seen. P3's feed swaps the source and keeps the shape.
 *
 * `useChatAttention` holds every live space's chat cards (P2-h, WS35-16): the
 * strip's tiles, the logo and the Spaces menu read the hidden spaces' from it.
 */
import { computed, type ComputedRef, type Ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { SpaceAttention } from '@renderer/composables/useSpacesStrip'
import { attentionLine } from '@renderer/utils/chatNotification'
import { agentBrandLabel } from '@shared/agentBrands'
import type { SpaceId } from '@shared/spaces'
import type { PermissionRequest } from '@shared/streamEvents'

/** What opening an item shows: its chat, or its card in Familiar's feed. */
export type NeedsYouTarget =
  | { kind: 'conversation'; conversationId: string }
  | { kind: 'familiar'; cardId: string }

export interface NeedsYouItem extends SpaceAttention {
  /** The permission request's or approval's id, so a row keeps its identity. */
  id: string
  /** The registry id of the space it belongs to. */
  spaceId: string
  /** Where it came from: the chat's title, or the familiar's name. */
  context: string
  target: NeedsYouTarget
}

const trimSlash = (p: string): string => p.replace(/[\\/]+$/, '')

/** A question card's first question, so the row reads as what is being asked. */
function firstQuestion(req: PermissionRequest): string | null {
  const questions = req.toolInput.questions as { question?: string }[] | undefined
  return questions?.[0]?.question?.trim() || null
}

const byAge = (a: NeedsYouItem, b: NeedsYouItem): number => a.createdAt - b.createdAt

/**
 * Every live space's pending permission and question cards, keyed by space,
 * oldest first. A chat belongs to the space whose list it was loaded from; one
 * not recorded yet (a brand-new thread) is the shown space's. Hub chats are
 * left out: the Hub is on screen whenever they are.
 */
export function useChatAttention(): ComputedRef<Map<SpaceId, NeedsYouItem[]>> {
  const chatStore = useChatStore()
  return computed(() => {
    const bySpace = new Map<SpaceId, NeedsYouItem[]>()
    for (const convId of chatStore.conversationsNeedingInput) {
      if (chatStore.inHub(convId)) continue
      const spaceId = chatStore.spaceOfConversation(convId) ?? shownSpaceId.value
      if (!spaceId) continue
      const agent = chatStore.agentConfigFor(convId)
      const name = agent?.label ?? (agent?.brand ? agentBrandLabel(agent.brand) : 'Agent')
      const context = chatStore.summaryOf(convId)?.title || 'Untitled chat'
      const items = bySpace.get(spaceId) ?? []
      for (const req of chatStore.getPermissionsFor(convId)) {
        items.push({
          id: req.requestId,
          spaceId,
          kind:
            req.toolName === 'AskUserQuestion' || req.toolName === 'ExitPlanMode'
              ? 'ask_user'
              : 'permission',
          label:
            (req.toolName === 'AskUserQuestion' && firstQuestion(req)) ||
            `${name} ${attentionLine(req.toolName)}`,
          createdAt: req.receivedAt ?? 0,
          context,
          target: { kind: 'conversation', conversationId: convId }
        })
      }
      bySpace.set(spaceId, items)
    }
    for (const items of bySpace.values()) items.sort(byAge)
    return bySpace
  })
}

/** `liveId` is the open space's registry id (`useSpaceRegistry().liveId`). */
export function useNeedsYou(liveId: Readonly<Ref<string | null>>): ComputedRef<NeedsYouItem[]> {
  const appStore = useAppStore()
  const familiar = useFamiliarStore()
  const workspace = useWorkspaceStore()
  const chatAttention = useChatAttention()

  /** The open space's folders, for matching Familiar runs to it. */
  const roots = computed(() => {
    const paths = workspace.folders.map((f) => f.path)
    if (appStore.currentProject) paths.push(appStore.currentProject.path)
    return new Set(paths.map(trimSlash))
  })

  const approvalItems = (spaceId: string): NeedsYouItem[] => {
    const accessRoot = new Map(familiar.accesses.map((a) => [a.id, a.projectRoot]))
    return familiar.inbox.flatMap((item): NeedsYouItem[] => {
      if (item.kind !== 'approval' || item.approval.status !== 'pending') return []
      const { approval } = item
      // Its feed card shares the inbox item's id and knows the run's access.
      const accessId =
        familiar.cards.find((c) => c.id === item.id)?.accessId ??
        familiar.runs.find((r) => r.id === approval.runId)?.accessId
      const root = accessId ? accessRoot.get(accessId) : null
      // Personal runs and other projects' runs aren't this space's.
      if (!root || !roots.value.has(trimSlash(root))) return []
      return [
        {
          id: approval.id,
          spaceId,
          kind: 'approval',
          label: approval.summary,
          createdAt: approval.createdAt,
          context: familiar.name,
          target: { kind: 'familiar', cardId: item.id }
        }
      ]
    })
  }

  return computed(() => {
    const spaceId = liveId.value
    if (!spaceId) return []
    return [...(chatAttention.value.get(spaceId) ?? []), ...approvalItems(spaceId)].sort(byAge)
  })
}
