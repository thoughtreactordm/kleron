/**
 * The Hub's Needs you list (spec-hub H7): every unresolved item that waits on
 * you, oldest first. The masthead's "N need you" badge counts the same list.
 *
 * P1 has no cross-space feed, so the source is the open space's own stores:
 * pending permission and question cards in its chats (the Kleron MCP's
 * `kleron_ask_user` and plan reviews arrive as those cards too), and pending
 * Familiar approvals on runs in its folders. An item leaves the list when its
 * card or approval is resolved. P3's feed swaps the source and keeps the shape.
 */
import { computed, type ComputedRef, type Ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore } from '@renderer/stores/chat'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import type { SpaceAttention } from '@renderer/composables/useSpacesStrip'
import { attentionLine } from '@renderer/utils/chatNotification'
import { agentBrandLabel } from '@shared/agentBrands'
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

/** `liveId` is the open space's registry id (`useSpaceRegistry().liveId`). */
export function useNeedsYou(liveId: Readonly<Ref<string | null>>): ComputedRef<NeedsYouItem[]> {
  const appStore = useAppStore()
  const chatStore = useChatStore()
  const familiar = useFamiliarStore()
  const workspace = useWorkspaceStore()

  /** The open space's folders, for matching Familiar runs to it. */
  const roots = computed(() => {
    const paths = workspace.folders.map((f) => f.path)
    if (appStore.currentProject) paths.push(appStore.currentProject.path)
    return new Set(paths.map(trimSlash))
  })

  const chatItems = (spaceId: string): NeedsYouItem[] =>
    chatStore.conversationsNeedingInput
      // The Hub chat is on screen beside the list; it isn't the space's.
      .filter((convId) => !chatStore.inHub(convId))
      .flatMap((convId) => {
        const agent = chatStore.agentConfigFor(convId)
        const name = agent?.label ?? (agent?.brand ? agentBrandLabel(agent.brand) : 'Agent')
        const context = chatStore.summaryOf(convId)?.title || 'Untitled chat'
        return chatStore.getPermissionsFor(convId).map(
          (req): NeedsYouItem => ({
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
        )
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
    return [...chatItems(spaceId), ...approvalItems(spaceId)].sort(
      (a, b) => a.createdAt - b.createdAt
    )
  })
}
