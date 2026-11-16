/**
 * The Hub's Needs you list (spec-hub H7): every unresolved item that waits on
 * you, in every live space, oldest first. The masthead's "N need you" badge
 * counts the same list, and the strip's tiles, the logo and the Spaces menu
 * read it per space (`useNeedsYouBySpace`).
 *
 * The source is the stores: pending permission and question cards in each
 * live space's chats (the Kleron MCP's `kleron_ask_user` and plan reviews
 * arrive as those cards too), and pending Familiar approvals on runs in its
 * folders. An item leaves the list when its card or approval is resolved, not
 * when it is seen.
 *
 * Permission prompts and approvals are answered right in the list (H36); a
 * question or a plan review opens its space, since it needs the thread.
 */
import { computed, type ComputedRef } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { SpaceAttention } from '@renderer/composables/useSpacesStrip'
import { attentionLine } from '@renderer/utils/chatNotification'
import { agentBrandLabel } from '@shared/agentBrands'
import type { Approval } from '@shared/familiar/types'
import type { SpaceId } from '@shared/spaces'
import type { PermissionRequest } from '@shared/streamEvents'

/** What opening or answering an item acts on: its chat card, or its Familiar approval. */
export type NeedsYouTarget =
  | { kind: 'conversation'; conversationId: string; toolName: string }
  | { kind: 'familiar'; cardId: string; approval: Approval }

/** An answer the list offers inline (H36). */
export type NeedsYouAction = 'allow' | 'deny'

export interface NeedsYouItem extends SpaceAttention {
  /** The permission request's or approval's id, so a row keeps its identity. */
  id: string
  /** The registry id of the space it belongs to. */
  spaceId: string
  /** Where it came from: the chat's title, or the familiar's name. */
  context: string
  target: NeedsYouTarget
  /** Inline answers; empty when the item must be answered in its space. */
  actions: NeedsYouAction[]
}

const trimSlash = (p: string): string => p.replace(/[\\/]+$/, '')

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
 * Pending Familiar approvals, each credited to the live space whose folders
 * hold its run's project. The shown space wins a folder two spaces share.
 * Personal runs and runs outside every live space are left out.
 */
function useApprovalAttention(): ComputedRef<NeedsYouItem[]> {
  const appStore = useAppStore()
  const familiar = useFamiliarStore()
  const workspace = useWorkspaceStore()

  const spaceRoots = computed(() =>
    [...appStore.liveSpaceIds]
      .sort((a, b) => Number(b === shownSpaceId.value) - Number(a === shownSpaceId.value))
      .map((id) => {
        // Null until the space is first shown (WS35-18); it has no runs of ours yet.
        const paths = workspace.workspaceFor(id)?.folders.map((f) => f.path) ?? []
        const project = appStore.projectFor(id)
        if (project) paths.push(project.path)
        return { id, roots: new Set(paths.map(trimSlash)) }
      })
  )

  return computed(() => {
    const accessRoot = new Map(familiar.accesses.map((a) => [a.id, a.projectRoot]))
    return familiar.inbox.flatMap((item): NeedsYouItem[] => {
      if (item.kind !== 'approval' || item.approval.status !== 'pending') return []
      const { approval } = item
      // Its feed card shares the inbox item's id and knows the run's access.
      const accessId =
        familiar.cards.find((c) => c.id === item.id)?.accessId ??
        familiar.runs.find((r) => r.id === approval.runId)?.accessId
      const root = accessId ? accessRoot.get(accessId) : null
      const space = root && spaceRoots.value.find((s) => s.roots.has(trimSlash(root)))
      if (!space) return []
      return [
        {
          id: approval.id,
          spaceId: space.id,
          kind: 'approval',
          label: approval.summary,
          createdAt: approval.createdAt,
          context: familiar.name,
          target: { kind: 'familiar', cardId: item.id, approval },
          actions: [
            ...(item.actions.includes('approve') ? (['allow'] as const) : []),
            ...(item.actions.includes('deny') ? (['deny'] as const) : [])
          ]
        }
      ]
    })
  })
}

/**
 * Every live space's items, keyed by space, oldest first. A chat belongs to
 * the space whose list it was loaded from; one not recorded yet (a brand-new
 * thread) is the shown space's. Hub chats are left out: the Hub is on screen
 * whenever they are.
 */
export function useNeedsYouBySpace(): ComputedRef<Map<SpaceId, NeedsYouItem[]>> {
  const chatAttention = useChatAttention()
  const approvalAttention = useApprovalAttention()
  return computed(() => {
    const bySpace = new Map<SpaceId, NeedsYouItem[]>()
    for (const item of [...chatAttention.value, ...approvalAttention.value]) {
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
  const approvalAttention = useApprovalAttention()
  return computed(() => [...chatAttention.value, ...approvalAttention.value].sort(byAge))
}
