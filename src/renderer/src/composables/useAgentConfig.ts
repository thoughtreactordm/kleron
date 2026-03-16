import { computed } from 'vue'

import type { AgentConfig } from '@renderer/types'

/** Claude Code headless flags — includes --dangerously-skip-permissions for non-interactive writes */
const CLAUDE_HEADLESS = '-p --verbose --output-format stream-json --dangerously-skip-permissions'

/** Cursor agent headless flags — uses --force (no --verbose or --dangerously-skip-permissions) */
const CURSOR_HEADLESS = '-p --force --output-format stream-json'

const PHASE1_AGENTS: AgentConfig[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    cliCommand: 'claude',
    promptMode: 'inline-prompt',
    shell: 'powershell',
    headlessFlags: CLAUDE_HEADLESS
  },
  {
    id: 'composer',
    label: 'Composer 1.5',
    cliCommand: 'agent',
    promptMode: 'inline-prompt',
    shell: 'powershell',
    headlessFlags: CURSOR_HEADLESS,
    promptFromStdin: false,
    specFilePromptTemplate:
      'Read and implement the full specification in this file. Treat it as the single source of truth: {path}'
  }
]

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useAgentConfig() {
  const agents = computed(() => PHASE1_AGENTS)
  const defaultAgent = computed(() => PHASE1_AGENTS[0])

  function getAgentById(id: string): AgentConfig | undefined {
    return PHASE1_AGENTS.find((a) => a.id === id)
  }

  return { agents, defaultAgent, getAgentById }
}
