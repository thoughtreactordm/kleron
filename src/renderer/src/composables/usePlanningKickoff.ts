// composables/usePlanningKickoff.ts — Agent Planning with the squad off
// (spec-spec-to-ship K9, WS43-12). A card the user moves into Agent Planning
// starts a watched chat on the card's agent and effort with the planning
// prompt; its `kleron_plan_propose` raises the inline approval card (WS43-10).
// With the squad on, SquadRouting routes the card to a Familiar instead.

import { getCurrentScope, onScopeDispose } from 'vue'
import { AGENT_PLANNING_STATUS, type KanbanCard } from '@shared/kanban'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { onAppEvent } from '@renderer/utils/appEvents'
import { notifyError } from '@renderer/utils/notifyError'
import { useAgentConfig } from './useAgentConfig'
import { useKickoff } from './useKickoff'

/** Start planning chats for cards moved into Agent Planning. Install once, from the app bootstrap. */
export function usePlanningKickoff(): void {
  const chat = useChatStore()
  const settings = useSettingsStore()
  const { availableAgents } = useAgentConfig()
  const { kickoffCard } = useKickoff()
  const toast = useToast()

  async function plan(card: KanbanCard): Promise<void> {
    const agent =
      availableAgents.value.find((a) => a.id === card.agent) ??
      chat.selectedAgent ??
      availableAgents.value[0]
    if (!agent) {
      notifyError({
        title: `Couldn't plan "${card.title}"`,
        description:
          'No agent is set up to run the planning chat. Add one in Settings → Agents, then move the card into Agent Planning again.'
      })
      return
    }
    const result = await kickoffCard({
      card,
      agent,
      effort: card.effort ?? chat.selectedEffort ?? null,
      planning: true
    })
    if (result.status === 'started') {
      toast.add({
        title: 'Planning started',
        description: `${agent.label} is planning "${card.title}" in a new chat.`,
        color: 'success',
        icon: 'i-lucide-map'
      })
    } else if (result.status === 'orphan-confirm-needed') {
      notifyError({
        title: `Didn't plan "${card.title}"`,
        description:
          'It is already being worked in a worktree. Finish or discard that work, then move it into Agent Planning again.'
      })
    } else if (result.status === 'error') {
      notifyError({
        title: `Couldn't plan "${card.title}"`,
        description: `${result.message}. Move the card out of Agent Planning and back in to try again.`
      })
    }
  }

  const off = onAppEvent('kanban:card-moved', ({ card }) => {
    if (card.status !== AGENT_PLANNING_STATUS) return
    if (settings.get('familiar.enabled')) return
    return plan(card).catch((error: unknown) =>
      notifyError({
        title: `Couldn't plan "${card.title}"`,
        error,
        description: 'Move the card out of Agent Planning and back in to try again.'
      })
    )
  })
  if (getCurrentScope()) onScopeDispose(off)
}
