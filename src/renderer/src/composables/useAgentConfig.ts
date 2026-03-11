import { computed } from 'vue'
import type { AgentConfig } from '@renderer/types'

const AGENTS: AgentConfig[] = [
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
    flagFormat: '--file {path}',
    shell: 'powershell'
  }
]

export function useAgentConfig() {
  const agents = computed(() => AGENTS)
  const defaultAgent = computed(() => AGENTS[0])

  function getAgentById(id: string): AgentConfig | undefined {
    return AGENTS.find((a) => a.id === id)
  }

  return { agents, defaultAgent, getAgentById }
}
