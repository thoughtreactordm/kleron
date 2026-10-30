// The access and directive forms' agent and effort pickers (WS31-26): the chat's agent
// catalog cut to FAMILIAR_VERIFIED_BRANDS, keyed by the `<brand>:<model>` ids
// an access or directive stores. The "default" choice and effort use the card editor's
// sentinels, since reka-ui reserves `''`.

import { computed, onMounted } from 'vue'
import type { AgentBrand } from '@shared/adapters/types'
import { agentBrandLabel } from '@shared/agentBrands'
import {
  FAMILIAR_DEFAULT_AGENT_ID,
  FAMILIAR_ROUTED_AGENT_ID,
  FAMILIAR_VERIFIED_BRANDS,
  agentIdBrand,
  runAgentLabel,
  type FamiliarEffort,
  type AgentChoice
} from '@shared/familiar/types'
import type { AgentConfig } from '@renderer/types'
import { ensureLazyCatalogsLoaded, useAgentConfig } from '@renderer/composables/useAgentConfig'
import {
  NO_AGENT,
  NO_EFFORT,
  effortChoices,
  type AgentFieldItem,
  type EffortFieldItem
} from '@renderer/composables/useKanbanCardFields'

const ROUTED_ICON = 'i-lucide-route'

/** The picker's two fields, sentinels for "default". */
export interface AgentFields {
  agent: string
  effort: FamiliarEffort | typeof NO_EFFORT
}

/** A catalog agent as an access or directive stores it; null when it names no CLI model. */
function familiarAgentId(agent: AgentConfig): string | null {
  return agent.brand && agent.model ? `${agent.brand}:${agent.model}` : null
}

/** The picker fields for a stored agent. The bare default id reads as "default". */
export function agentFields(agent: AgentChoice | null | undefined): AgentFields {
  return {
    agent: !agent || agent.id === FAMILIAR_DEFAULT_AGENT_ID ? NO_AGENT : agent.id,
    effort: agent?.effort ?? NO_EFFORT
  }
}

/** The agent to save; null when both fields are on their default. */
export function fromAgentFields(fields: AgentFields): AgentChoice | null {
  const effort = fields.effort === NO_EFFORT ? undefined : fields.effort
  if (fields.agent === NO_AGENT && !effort) return null
  return {
    id: fields.agent === NO_AGENT ? FAMILIAR_DEFAULT_AGENT_ID : fields.agent,
    ...(effort && { effort })
  }
}

// A bag of item builders for one form; spelling the type out adds noise.
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useFamiliarAgents() {
  const { agents, isAgentAvailable } = useAgentConfig()
  onMounted(() => ensureLazyCatalogsLoaded())

  const verified = computed(() =>
    agents.value.filter(
      (a) => a.brand && FAMILIAR_VERIFIED_BRANDS.includes(a.brand) && familiarAgentId(a)
    )
  )

  /**
   * Default first, then routing through the profile (WS31-27), then each
   * verified brand's models; a saved id the catalog lost stays.
   */
  function agentItems(defaultLabel: string, current: string): AgentFieldItem[] {
    const items: AgentFieldItem[] = [
      { label: defaultLabel, value: NO_AGENT, icon: 'i-lucide-sparkles' },
      { label: 'Route through the profile', value: FAMILIAR_ROUTED_AGENT_ID, icon: ROUTED_ICON }
    ]
    for (const brand of FAMILIAR_VERIFIED_BRANDS) {
      const list = verified.value.filter((a) => a.brand === brand)
      if (!list.length) continue
      items.push({ type: 'label', label: agentBrandLabel(brand) })
      for (const agent of list) {
        items.push({
          label: agent.label,
          value: familiarAgentId(agent)!,
          icon: agent.icon,
          disabled: !isAgentAvailable(agent)
        })
      }
    }
    if (current !== NO_AGENT && !items.some((i) => i.value === current)) {
      items.push({ label: runAgentLabel({ agentId: current }) ?? current, value: current })
    }
    return items
  }

  /**
   * The efforts `agent` takes; "default" runs Claude, so it gets Claude's, and
   * so does a routed agent, whose effort a non-Claude pick drops when it can't take it.
   */
  function effortItems(agent: string): EffortFieldItem[] {
    const id =
      agent === NO_AGENT || agent === FAMILIAR_ROUTED_AGENT_ID ? FAMILIAR_DEFAULT_AGENT_ID : agent
    const brand = agentIdBrand(id) as AgentBrand
    return [{ label: 'Default', value: NO_EFFORT }, ...effortChoices({ brand })]
  }

  /** The icon of the picked agent, for the select's leading slot. */
  function agentIcon(agent: string): string {
    if (agent === FAMILIAR_ROUTED_AGENT_ID) return ROUTED_ICON
    return verified.value.find((a) => familiarAgentId(a) === agent)?.icon ?? 'i-lucide-sparkles'
  }

  return { agentItems, effortItems, agentIcon }
}
