import { computed } from 'vue'

import type { AgentConfig } from '@renderer/types'

const PHASE1_AGENTS: AgentConfig[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    cliCommand: 'claude',
    promptMode: 'inline-prompt',
    shell: 'powershell'
  },
  {
    id: 'composer',
    label: 'Composer 1.5',
    cliCommand: 'agent',
    promptMode: 'inline-prompt',
    shell: 'powershell'
  }
]

export function useAgentConfig() {
  const agents = computed(() => PHASE1_AGENTS)
  const defaultAgent = computed(() => PHASE1_AGENTS[0])

  function getAgentById(id: string): AgentConfig | undefined {
    return PHASE1_AGENTS.find((a) => a.id === id)
  }

  return { agents, defaultAgent, getAgentById }
}
