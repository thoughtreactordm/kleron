import { computed } from 'vue'

import type { AgentConfig } from '@renderer/types'
import type { ResolvedTerminalShellId } from '@shared/terminalShell'
import { useSettingsStore } from '@renderer/stores/settings'
import { getOpenAIModelCapability } from '@shared/modelCapabilities'

/** Windows .ps1 shim fails on execution policy — use .cmd entrypoint instead */
const CODEX_CMD = window?.api?.platform === 'win32' ? 'codex.cmd' : 'codex'
const GEMINI_CMD = window?.api?.platform === 'win32' ? 'gemini.cmd' : 'gemini'
const AGENT_SHELL: ResolvedTerminalShellId =
  window?.api?.platform === 'win32'
    ? 'powershell'
    : window?.api?.platform === 'darwin'
      ? 'zsh'
      : 'bash'

/** Claude Code headless flags — includes --dangerously-skip-permissions for non-interactive writes */
const CLAUDE_HEADLESS = '-p --verbose --output-format stream-json --dangerously-skip-permissions'

/** Cursor agent headless flags — uses --force (no --verbose or --dangerously-skip-permissions) */
const CURSOR_HEADLESS = '-p --force --output-format stream-json'

/** Gemini CLI headless flags — --yolo for auto-approve, -o stream-json for NDJSON output.
 * NOTE: does NOT include --prompt-interactive — that flag is added in buildCommandParts
 * with the prompt text or "" for stdin, keeping Gemini in interactive mode (richer responses). */
const GEMINI_HEADLESS = '--output-format stream-json --yolo'

/** Shared Cursor agent config — promptFromStdin false, spec passed via template */
const CURSOR_AGENT_BASE = {
  cliCommand: 'agent',
  icon: 'simple-icons:cursor',
  brand: 'cursor' as const,
  promptMode: 'inline-prompt' as const,
  shell: AGENT_SHELL,
  headlessFlags: CURSOR_HEADLESS,
  promptFromStdin: false,
  specFilePromptTemplate:
    'Read and implement the full specification in this file. Treat it as the single source of truth: {path}'
}

const GEMINI_BASE = {
  icon: 'simple-icons:googlegemini',
  brand: 'google' as const,
  cliCommand: GEMINI_CMD,
  promptMode: 'inline-prompt' as const,
  shell: AGENT_SHELL,
  headlessFlags: GEMINI_HEADLESS,
  supportsRemoteControl: false,
  supportsResume: true,
  supportsEffort: false,
  supportsVision: true
}

const CLAUDE_BASE = {
  icon: 'simple-icons:claude',
  brand: 'claude' as const,
  cliCommand: 'claude',
  promptMode: 'inline-prompt' as const,
  shell: AGENT_SHELL,
  headlessFlags: CLAUDE_HEADLESS,
  supportsRemoteControl: true,
  supportsResume: true,
  supportsEffort: true,
  supportsStreamInput: true,
  supportsVision: true,
  streamInputFlags: [
    '--verbose',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--dangerously-skip-permissions'
  ]
}

/** Pi headless flags — JSON stream mode with non-interactive print */
const PI_HEADLESS = '--mode json -p'

const PI_BASE = {
  icon: 'i-lucide-pi',
  brand: 'pi' as const,
  cliCommand: 'pi',
  promptMode: 'inline-prompt' as const,
  shell: AGENT_SHELL,
  headlessFlags: PI_HEADLESS,
  supportsRemoteControl: false,
  supportsResume: false,
  supportsEffort: false
}

const PHASE1_AGENTS: AgentConfig[] = [
  // -- Claude Code (via `claude` CLI) --
  {
    ...CLAUDE_BASE,
    id: 'claude-opus-4.8',
    label: 'Opus 4.8',
    model: 'claude-opus-4-8'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-opus-4.7',
    label: 'Opus 4.7',
    model: 'claude-opus-4-7'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-opus-4.6-1m',
    label: 'Opus 4.6 (1M)',
    model: 'claude-opus-4-6[1m]'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-opus-4.6',
    label: 'Opus 4.6',
    model: 'claude-opus-4-6'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-sonnet',
    label: 'Sonnet',
    model: 'sonnet'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-haiku',
    label: 'Haiku',
    model: 'haiku'
  },
  // -- Codex (via `codex` CLI) --
  ...(
    [
      { id: 'codex-gpt-5.5', label: 'GPT 5.5', model: 'gpt-5.5' },
      { id: 'codex-gpt-5.4-pro', label: 'GPT 5.4 Pro', model: 'gpt-5.4-pro' },
      { id: 'codex-gpt-5.4', label: 'GPT 5.4', model: 'gpt-5.4' },
      { id: 'codex-gpt-5.4-mini', label: 'GPT 5.4 Mini', model: 'gpt-5.4-mini' },
      { id: 'codex-gpt-5.3-codex', label: 'GPT 5.3 Codex', model: 'gpt-5.3-codex' },
      { id: 'codex-gpt-5.2', label: 'GPT 5.2', model: 'gpt-5.2' }
    ] as const
  ).map((m) => ({
    ...m,
    icon: 'simple-icons:openai',
    brand: 'openai' as const,
    cliCommand: CODEX_CMD,
    promptMode: 'inline-prompt' as const,
    shell: AGENT_SHELL,
    headlessFlags: 'exec --json --full-auto',
    supportsRemoteControl: false,
    supportsResume: getOpenAIModelCapability(m.model)?.supportsResume ?? true,
    supportsEffort: getOpenAIModelCapability(m.model)?.supportsReasoningEffort ?? true,
    validEfforts: getOpenAIModelCapability(m.model)?.reasoningEfforts,
    capability: getOpenAIModelCapability(m.model),
    // Codex CLI prompts are text/stdin in this app today. Keep the model's
    // vision capability separate from this transport flag until image bytes or
    // file parts are actually sent through Codex/OpenAI Responses.
    supportsVision: false
  })),
  // -- Gemini (via `gemini` CLI) --
  ...(
    [
      { id: 'gemini-3-pro', label: 'Gemini 3 Pro', model: 'gemini-3-pro-preview' },
      { id: 'gemini-3-flash', label: 'Gemini 3 Flash', model: 'gemini-3-flash-preview' },
      { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', model: 'gemini-2.5-pro' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', model: 'gemini-2.5-flash' }
    ] as const
  ).map((m) => ({
    ...m,
    ...GEMINI_BASE
  })),
  // -- Cursor (via `agent` CLI) — Composer models --
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-composer-2.5',
    label: 'Composer 2.5',
    model: 'composer-2.5'
  },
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
    id: 'cursor-opus-4.8',
    label: 'Opus 4.8',
    model: 'claude-opus-4-8'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-opus-4.7',
    label: 'Opus 4.7',
    model: 'claude-opus-4-7'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-opus-4.6',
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

interface PiModelEntry {
  id: string
  label: string
  enabled: boolean
}

function buildPiAgents(models: PiModelEntry[]): AgentConfig[] {
  return models
    .filter((m) => m.enabled)
    .map((m) => ({
      ...PI_BASE,
      id: `pi-${m.id.replace(/\//g, '-')}`,
      label: m.label,
      model: m.id,
      capability: getOpenAIModelCapability(m.id),
      supportsEffort:
        getOpenAIModelCapability(m.id)?.supportsReasoningEffort ?? PI_BASE.supportsEffort,
      validEfforts: getOpenAIModelCapability(m.id)?.reasoningEfforts,
      // Pi's provider/model syntax does not guarantee that the transport can
      // send binary image parts, even when the underlying OpenAI model can see.
      supportsVision: false
    }))
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useAgentConfig() {
  const settingsStore = useSettingsStore()

  const agents = computed(() => {
    const piModels = (settingsStore.get('pi.models') as PiModelEntry[]) ?? []
    return [...PHASE1_AGENTS, ...buildPiAgents(piModels)]
  })

  const defaultAgent = computed(() => PHASE1_AGENTS[0])

  function getAgentById(id: string): AgentConfig | undefined {
    return agents.value.find((a) => a.id === id)
  }

  return { agents, defaultAgent, getAgentById }
}
