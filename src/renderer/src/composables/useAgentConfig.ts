import { computed } from 'vue'

import type { AgentConfig } from '@renderer/types'

const PHASE1_AGENTS: AgentConfig[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    cliCommand: 'claude',
    flagFormat: '--file {path}',
    shell: 'powershell'
  },
  {
    id: 'composer',
    label: 'Composer 1.5',
    cliCommand: 'cursor',
    // TODO: verify Composer 1.5 CLI invocation syntax before WS-6 testing
    flagFormat: '--file {path}',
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
