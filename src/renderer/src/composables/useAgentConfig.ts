import { computed } from 'vue'

import type { AgentConfig } from '@renderer/types'

/** Claude Code headless flags — includes --dangerously-skip-permissions for non-interactive writes */
const CLAUDE_HEADLESS = '-p --verbose --output-format stream-json --dangerously-skip-permissions'

/** Cursor agent headless flags — uses --force (no --verbose or --dangerously-skip-permissions) */
const CURSOR_HEADLESS = '-p --force --output-format stream-json'

/** Shared Cursor agent config — promptFromStdin false, spec passed via template */
const CURSOR_AGENT_BASE = {
  cliCommand: 'agent',
  icon: 'simple-icons:cursor',
  brand: 'cursor' as const,
  promptMode: 'inline-prompt' as const,
  shell: 'powershell' as const,
  headlessFlags: CURSOR_HEADLESS,
  promptFromStdin: false,
  specFilePromptTemplate:
    'Read and implement the full specification in this file. Treat it as the single source of truth: {path}'
}

const PHASE1_AGENTS: AgentConfig[] = [
  // -- Claude Code (via `claude` CLI) --
  {
    id: 'claude-opus',
    label: 'Opus',
    icon: 'simple-icons:claude',
    brand: 'claude',
    cliCommand: 'claude',
    model: 'opus',
    promptMode: 'inline-prompt',
    shell: 'powershell',
    headlessFlags: CLAUDE_HEADLESS,
    supportsRemoteControl: true,
    supportsResume: true
  },
  {
    id: 'claude-sonnet',
    label: 'Sonnet',
    icon: 'simple-icons:claude',
    brand: 'claude',
    cliCommand: 'claude',
    model: 'sonnet',
    promptMode: 'inline-prompt',
    shell: 'powershell',
    headlessFlags: CLAUDE_HEADLESS,
    supportsRemoteControl: true,
    supportsResume: true
  },
  {
    id: 'claude-haiku',
    label: 'Haiku',
    icon: 'simple-icons:claude',
    brand: 'claude',
    cliCommand: 'claude',
    model: 'haiku',
    promptMode: 'inline-prompt',
    shell: 'powershell',
    headlessFlags: CLAUDE_HEADLESS,
    supportsRemoteControl: true,
    supportsResume: true
  },
  // -- Cursor (via `agent` CLI) — Composer models --
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-composer-2',
    label: 'Composer 2',
    model: 'composer-2'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-composer-1.5',
    label: 'Composer 1.5',
    model: 'composer-1.5'
  },
  // -- Cursor (via `agent` CLI) — Claude models --
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-opus',
    label: 'Opus 4.6',
    model: 'claude-opus-4-6'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-sonnet',
    label: 'Sonnet 4.6',
    model: 'claude-sonnet-4-6'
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
