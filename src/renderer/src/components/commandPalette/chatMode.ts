import { computed, nextTick, ref, watch, type ComputedRef, type Ref } from 'vue'
import { useAgentConfig, ensureLazyCatalogsLoaded } from '@renderer/composables/useAgentConfig'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import { BRAND_CAPABILITY } from '@shared/capabilities'
import { agentBrandLabel } from '@shared/agentBrands'
import type { AgentConfig } from '@renderer/types'
import { getRecents, pushRecent } from './recents'
import type { PaletteContext, PaletteGroup } from './types'

export const BRAND_BADGE_COLORS: Record<string, string> = {
  claude: 'primary',
  openai: 'success',
  cursor: 'secondary',
  ollama: 'neutral',
  antigravity: 'info',
  kiro: 'warning',
  openrouter: 'neutral',
  'vercel-gateway': 'neutral',
  kimi: 'neutral'
}

export interface ChatMode {
  /** Picking a model, then typing the prompt for it. */
  phase: Ref<'agent' | 'prompt'>
  selectedAgent: Ref<AgentConfig | null>
  filteredAgents: ComputedRef<AgentConfig[]>
  /** Back to the model pick, with lazy catalogs loading (entering the mode). */
  reset: () => void
  chip: (agent: AgentConfig) => void
  unchip: () => void
  /** Kick the chipped agent off on `prompt`. */
  run: (prompt: string) => Promise<void>
  groups: (query: string) => PaletteGroup[]
}

/** `@` — pick a model, then run a one-shot kickoff prompt on it. */
export function useChatMode(ctx: PaletteContext, active: Ref<boolean>): ChatMode {
  const { agents } = useAgentConfig()
  const { kickoff } = useKickoff()
  const capStore = useCapabilitiesStore()
  const chatStore = useChatStore()
  const layoutStore = useLayoutStore()

  const phase = ref<'agent' | 'prompt'>('agent')
  const selectedAgent = ref<AgentConfig | null>(null)

  const filteredAgents = computed(() => {
    if (!active.value || phase.value !== 'agent') return []
    const query = ctx.searchTerm.value.toLowerCase().trim()
    if (!query) return agents.value

    return agents.value
      .map((agent) => ({
        agent,
        score: Math.max(
          fuzzyScore(query, agent.label),
          fuzzyScore(query, agent.brand ?? ''),
          fuzzyScore(query, agent.id)
        )
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ agent }) => agent)
  })

  watch(filteredAgents, (list) => {
    if (
      active.value &&
      phase.value === 'agent' &&
      ctx.searchTerm.value.trim() &&
      list.length === 1
    ) {
      nextTick(() => chip(list[0]!))
    }
  })

  function reset(): void {
    phase.value = 'agent'
    ensureLazyCatalogsLoaded()
    selectedAgent.value = null
  }

  function chip(agent: AgentConfig): void {
    selectedAgent.value = agent
    phase.value = 'prompt'
    ctx.searchTerm.value = ''
    ctx.remeasure()
  }

  function unchip(): void {
    selectedAgent.value = null
    phase.value = 'agent'
    ensureLazyCatalogsLoaded()
    ctx.searchTerm.value = ''
    ctx.remeasure()
  }

  async function run(prompt: string): Promise<void> {
    const agent = selectedAgent.value
    if (!agent) return

    const projectPath = ctx.projectPath() ?? ''
    pushRecent(projectPath || undefined, 'chat', prompt)

    ctx.close()

    // A kickoff's agent runs surface in the main window's terminal/agents panels,
    // and the pop-out doesn't wire the chat store — always run it in the main
    // window, which keeps its own effort/fafo defaults.
    if (ctx.isPopout) {
      ctx.dispatchToMain({ kind: 'chat', agentId: agent.id, prompt })
      return
    }

    try {
      await kickoff({
        agent,
        prompt,
        effort: chatStore.effectiveEffortFor(chatStore.currentConversationId),
        fafo: chatStore.fafoMode
      })
    } catch (error) {
      notifyError({ title: `Couldn't start ${agent.label}`, error })
      return
    }

    layoutStore.ensurePanel('terminal')
  }

  function agentGroups(): PaletteGroup[] {
    const byBrand = new Map<string, AgentConfig[]>()
    for (const agent of filteredAgents.value) {
      const brand = agent.brand ?? 'other'
      const list = byBrand.get(brand) ?? []
      list.push(agent)
      byBrand.set(brand, list)
    }

    const result: PaletteGroup[] = []
    for (const [brand, brandAgents] of byBrand) {
      const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
      const available = !cap || capStore.isAvailable(cap)
      const brandLabel = agentBrandLabel(brand)
      result.push({
        id: `brand-${brand}`,
        label: brandLabel,
        ignoreFilter: true,
        // Missing CLI → a single disabled row instead of the full model list.
        items:
          !available && cap
            ? [
                {
                  id: `brand-${brand}-unavailable`,
                  label: `${brandLabel} · not installed`,
                  icon: brandAgents[0]?.icon ?? 'i-lucide-bot',
                  disabled: true,
                  suffix: capStore.hintFor(cap),
                  onSelect: () => {}
                }
              ]
            : brandAgents.map((agent) => ({
                id: agent.id,
                label: agent.label,
                icon: agent.icon ?? 'i-lucide-bot',
                suffix: agent.brand ? agentBrandLabel(agent.brand) : undefined,
                onSelect: () => chip(agent)
              }))
      })
    }
    return result
  }

  function groups(query: string): PaletteGroup[] {
    if (phase.value === 'agent') return agentGroups()
    if (query.trim()) return []
    const recentPrompts = getRecents(ctx.projectPath(), 'chat')
    if (!recentPrompts.length) return []
    return [
      {
        id: 'recent-chat',
        label: 'Recent',
        ignoreFilter: true,
        items: recentPrompts.map((prompt) => ({
          id: `recent-chat-${prompt}`,
          label: prompt,
          icon: 'i-lucide-message-square',
          onSelect: () => void run(prompt)
        }))
      }
    ]
  }

  return { phase, selectedAgent, filteredAgents, reset, chip, unchip, run, groups }
}
