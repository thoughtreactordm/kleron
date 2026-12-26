import { codexNativeImages } from '@shared/agentImages'
import { isMac, isWindows } from '@shared/platform'
import { computed } from 'vue'

import type { AgentConfig } from '@renderer/types'
import type { ResolvedTerminalShellId } from '@shared/terminalShell'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useSettingsStore } from '@renderer/stores/settings'
import { getOpenAIModelCapability } from '@shared/modelCapabilities'
import { BRAND_CAPABILITY } from '@shared/capabilities'
import type { CapabilityId } from '@shared/capabilities'
import { getAdapter, hasNoCliTransport, isHttpAgenticBrand } from '@shared/adapters'
import type { AgentBrand, KleronAgentAdapter } from '@shared/adapters/types'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useCatalogModels } from '@renderer/composables/useCatalogModels'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { useMuseModels } from '@renderer/composables/useMuseModels'
import type { AntigravityModelVendor } from '@shared/antigravityCatalog'
import { KIRO_AGENT_PREFIX, useKiroModels } from '@renderer/composables/useKiroModels'
import { catalogBrands, type CatalogModelInfo } from '@shared/httpAgentic'
import { agentBrandIcon } from '@shared/agentBrands'
import { displayableModel } from '@renderer/composables/useSubagentStatus'
import { KIRO_ADAPTER } from '@shared/adapters/kiro'
import { MUSE_ADAPTER } from '@shared/adapters/muse'
import { ANTIGRAVITY_ADAPTER, ANTIGRAVITY_PLAN_ADAPTER } from '@shared/adapters/antigravity'
import { kiroEfforts, kiroHasPlanMode, type KiroCatalog } from '@shared/kiroCatalog'

/** Stable id prefix for synthesized Ollama agents (model name follows). */
export const OLLAMA_AGENT_PREFIX = 'ollama:'

/** Windows .ps1 shim fails on execution policy — use .cmd entrypoint instead */
const CODEX_CMD = isWindows() ? 'codex.cmd' : 'codex'
const AGENT_SHELL: ResolvedTerminalShellId = isWindows() ? 'powershell' : isMac() ? 'zsh' : 'bash'

/** Claude Code headless flags — includes --dangerously-skip-permissions for non-interactive writes */
const CLAUDE_HEADLESS = '-p --verbose --output-format stream-json --dangerously-skip-permissions'

/** Shared Cursor agent config — multi-turn via CursorExecSession, MCP via a Kleron-owned --plugin-dir */
const CURSOR_AGENT_BASE = {
  cliCommand: 'agent',
  icon: 'simple-icons:cursor',
  brand: 'cursor' as const,
  shell: AGENT_SHELL,
  headlessFlags: '-p --force --trust --output-format stream-json',
  supportsResume: true,
  supportsEffort: false,
  supportsVision: false
}

const CLAUDE_BASE = {
  icon: 'simple-icons:claude',
  brand: 'claude' as const,
  cliCommand: 'claude',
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

const PHASE1_AGENTS: AgentConfig[] = [
  // -- Claude Code (via `claude` CLI) --
  {
    ...CLAUDE_BASE,
    id: 'claude-opus-5.6',
    label: 'Opus 5.6',
    model: 'claude-opus-5-6'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-opus-5.5',
    label: 'Opus 5.5',
    model: 'claude-opus-5-5'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-opus-5',
    label: 'Opus 5',
    model: 'claude-opus-5'
  },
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
    id: 'claude-sonnet-5.6',
    label: 'Sonnet 5.6',
    model: 'claude-sonnet-5-6'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-sonnet-5.5',
    label: 'Sonnet 5.5',
    model: 'claude-sonnet-5-5'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-sonnet-5',
    label: 'Sonnet 5',
    model: 'claude-sonnet-5'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-sonnet',
    label: 'Sonnet 4.6',
    // Pin the version — the bare 'sonnet' alias now resolves to Sonnet 5.
    model: 'claude-sonnet-4-6'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-haiku',
    label: 'Haiku',
    model: 'haiku'
  },
  {
    ...CLAUDE_BASE,
    id: 'claude-fable-5.2',
    label: 'Fable 5.2',
    model: 'claude-fable-5-2',
    metered: true
  },
  // -- Codex (via `codex` CLI) --
  ...(
    [
      { id: 'codex-gpt-6.3-astra', label: 'GPT 6.3 Astra', model: 'gpt-6.3-astra' },
      { id: 'codex-gpt-6.2-astra', label: 'GPT 6.2 Astra', model: 'gpt-6.2-astra' },
      { id: 'codex-gpt-6-astra', label: 'GPT 6 Astra', model: 'gpt-6-astra' },
      { id: 'codex-gpt-6-astra-pro', label: 'GPT 6 Astra Pro', model: 'gpt-6-astra-pro' },
      { id: 'codex-gpt-6.2-sol', label: 'GPT 6.2 Sol', model: 'gpt-6.2-sol' },
      { id: 'codex-gpt-6.1-sol', label: 'GPT 6.1 Sol', model: 'gpt-6.1-sol' },
      { id: 'codex-gpt-6-sol', label: 'GPT 6 Sol', model: 'gpt-6-sol' },
      { id: 'codex-gpt-6.1-terra', label: 'GPT 6.1 Terra', model: 'gpt-6.1-terra' },
      { id: 'codex-gpt-6-luna', label: 'GPT 6 Luna', model: 'gpt-6-luna' },
      { id: 'codex-gpt-5.6-sol', label: 'GPT 5.6 Sol', model: 'gpt-5.6-sol' },
      { id: 'codex-gpt-5.6-terra', label: 'GPT 5.6 Terra', model: 'gpt-5.6-terra' },
      { id: 'codex-gpt-5.6-luna', label: 'GPT 5.6 Luna', model: 'gpt-5.6-luna' },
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
    shell: AGENT_SHELL,
    // --dangerously-bypass-approvals-and-sandbox (not --full-auto): codex's
    // workspace-write sandbox blocks the MCP client's localhost HTTP calls
    // mid-turn and its non-interactive approval path cancels MCP tool calls
    // ("user cancelled MCP tool call") — both verified on codex 0.137. Kleron's
    // isolation model is git worktrees, matching Claude's
    // --dangerously-skip-permissions semantics here.
    headlessFlags: 'exec --json --dangerously-bypass-approvals-and-sandbox',
    supportsRemoteControl: false,
    supportsResume: getOpenAIModelCapability(m.model)?.supportsResume ?? true,
    supportsEffort: getOpenAIModelCapability(m.model)?.supportsReasoningEffort ?? true,
    validEfforts: getOpenAIModelCapability(m.model)?.reasoningEfforts,
    capability: getOpenAIModelCapability(m.model),
    supportsVision: codexNativeImages(m.model)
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
  // -- Cursor (via `agent` CLI) — xAI models --
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-grok-4.7',
    label: 'Grok 4.7',
    model: 'grok-4.7'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-grok-4.6',
    label: 'Grok 4.6',
    model: 'grok-4.6'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-grok-4.5',
    label: 'Grok 4.5',
    model: 'grok-4.5'
  },
  // -- Cursor (via `agent` CLI) — OpenAI models --
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6.3-astra',
    label: 'GPT 6.3 Astra',
    model: 'gpt-6.3-astra'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6.2-astra',
    label: 'GPT 6.2 Astra',
    model: 'gpt-6.2-astra'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6-astra',
    label: 'GPT 6 Astra',
    model: 'gpt-6-astra'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6-astra-pro',
    label: 'GPT 6 Astra Pro',
    model: 'gpt-6-astra-pro'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6.2-sol',
    label: 'GPT 6.2 Sol',
    model: 'gpt-6.2-sol'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6.1-sol',
    label: 'GPT 6.1 Sol',
    model: 'gpt-6.1-sol'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6-sol',
    label: 'GPT 6 Sol',
    model: 'gpt-6-sol'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6.1-terra',
    label: 'GPT 6.1 Terra',
    model: 'gpt-6.1-terra'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-6-luna',
    label: 'GPT 6 Luna',
    model: 'gpt-6-luna'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-5.5',
    label: 'GPT 5.5',
    model: 'gpt-5.5'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-5.4-pro',
    label: 'GPT 5.4 Pro',
    model: 'gpt-5.4-pro'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-5.4',
    label: 'GPT 5.4',
    model: 'gpt-5.4'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-gpt-5.4-mini',
    label: 'GPT 5.4 Mini',
    model: 'gpt-5.4-mini'
  },
  // -- Cursor (via `agent` CLI) — Claude models --
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-opus-5.6',
    label: 'Opus 5.6',
    model: 'claude-opus-5-6'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-opus-5.5',
    label: 'Opus 5.5',
    model: 'claude-opus-5-5'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-opus-5',
    label: 'Opus 5',
    model: 'claude-opus-5'
  },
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
    id: 'cursor-sonnet-5.6',
    label: 'Sonnet 5.6',
    model: 'claude-sonnet-5-6'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-sonnet-5.5',
    label: 'Sonnet 5.5',
    model: 'claude-sonnet-5-5'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-sonnet-5',
    label: 'Sonnet 5',
    model: 'claude-sonnet-5'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-sonnet',
    label: 'Sonnet 4.6',
    model: 'claude-sonnet-4-6'
  },
  {
    ...CURSOR_AGENT_BASE,
    id: 'cursor-fable-5.2',
    label: 'Fable 5.2',
    model: 'claude-fable-5-2',
    metered: true
  }
]

/**
 * Synthesize an AgentConfig for each installed Ollama model so Ollama uses the
 * same `selectedAgent` path as every other brand. These have no CLI (the
 * in-process HTTP-agentic loop runs them) — `cliCommand` is nominal and unused.
 * The list is empty when Ollama isn't running / has no models, which is what
 * gates the brand in the picker (`ollama` is intentionally absent from
 * BRAND_CAPABILITY, so `isAgentAvailable` fails open).
 */
function buildOllamaAgents(models: { name: string }[]): AgentConfig[] {
  return models.map((m) => ({
    id: `${OLLAMA_AGENT_PREFIX}${m.name}`,
    label: m.name,
    model: m.name,
    brand: 'ollama' as const,
    icon: 'simple-icons:ollama',
    cliCommand: 'ollama',
    shell: AGENT_SHELL,
    supportsRemoteControl: false,
    supportsResume: false,
    supportsEffort: false,
    supportsStreamInput: false,
    supportsVision: false
  }))
}

/**
 * Synthesize an AgentConfig per catalog entry of a key-gated HTTP-agentic brand
 * (OpenRouter, Vercel AI Gateway), id'd `<brand>:<model id>`. Empty when the
 * API key is unset or the catalog fetch failed — these brands are absent from
 * BRAND_CAPABILITY, so `isAgentAvailable` fails open and the picker simply
 * hides the brand group when this list is empty.
 */
function buildCatalogAgents(brand: AgentBrand, models: CatalogModelInfo[]): AgentConfig[] {
  return models.map((m) => ({
    id: `${brand}:${m.id}`,
    label: m.label,
    model: m.id,
    brand,
    icon: agentBrandIcon(brand),
    cliCommand: brand,
    shell: AGENT_SHELL,
    supportsRemoteControl: false,
    supportsResume: false,
    // Only the levels the gateway's catalog lists for this model, so the
    // picker never offers one the upstream would reject or ignore.
    supportsEffort: !!m.efforts?.length,
    ...(m.efforts?.length && { validEfforts: m.efforts }),
    supportsStreamInput: false,
    supportsVision: m.vision,
    supportsToolUse: m.tools,
    metered: true
  }))
}

/** Stable id prefix for synthesized Antigravity agents (`antigravity:<model key>`). */
export const ANTIGRAVITY_AGENT_PREFIX = 'antigravity:'

/**
 * Synthesize an AgentConfig per discovered Muse model. The chat runs on
 * `muse acp` through its own session, so `cliCommand` is nominal. Agent ids
 * keep the static list's shape (`muse-ember-1.1`) so persisted selections
 * resolve unchanged whether they came from the fallback list or the catalog.
 */
function buildMuseAgents(models: { key: string; displayName: string }[]): AgentConfig[] {
  return models.map((m) => {
    const label =
      m.displayName !== m.key
        ? m.displayName
        : m.key
            .replace(/^muse-/, '')
            .replace(/-/g, ' ')
            .replace(/^([a-z])/, (c) => c.toUpperCase())
    return {
      id: m.key,
      label,
      model: m.key,
      brand: 'muse' as const,
      adapter: MUSE_ADAPTER,
      icon: agentBrandIcon('muse'),
      cliCommand: 'muse',
      shell: AGENT_SHELL,
      supportsRemoteControl: false,
      supportsResume: true,
      supportsEffort: false,
      supportsVision: true
    }
  })
}

/**
 * Synthesize an AgentConfig per discovered Antigravity model. The chat runs on
 * `agy acp` through its own session, so `cliCommand` is nominal and unused,
 * same as Ollama/OpenRouter. No API key gate —
 * `antigravity` is intentionally absent from BRAND_CAPABILITY, so
 * `isAgentAvailable` fails open; discovery itself reports install/sign-in
 * problems via `health` rather than gating the brand out of the picker.
 * `adapter` says whether Plan is offered (`antigravityAdapterFor`).
 */
function buildAntigravityAgents(
  models: { key: string; displayName: string; vendor?: AntigravityModelVendor }[],
  adapter: KleronAgentAdapter = ANTIGRAVITY_ADAPTER
): AgentConfig[] {
  return models.map((m) => ({
    id: `${ANTIGRAVITY_AGENT_PREFIX}${m.key}`,
    label: m.displayName,
    model: m.key,
    brand: 'antigravity' as const,
    adapter,
    // Google's glyph for the whole group. Pickers draw the vendor's
    // glyph with a Google badge for a third party; chat and other surfaces show Google.
    icon: 'simple-icons:google',
    vendor: m.vendor,
    cliCommand: 'antigravity',
    shell: AGENT_SHELL,
    supportsRemoteControl: false,
    supportsResume: true,
    supportsEffort: false,
    supportsStreamInput: false,
    supportsVision: false,
    supportsToolUse: true
  }))
}

/**
 * Plan for Antigravity only where the session offers a `plan` mode. Like Kiro,
 * Plan stays offered until the catalog has loaded, so a restored Plan chat
 * isn't reset on boot.
 */
export function antigravityAdapterFor(catalog: {
  loaded: boolean
  modes: readonly string[]
}): KleronAgentAdapter {
  return !catalog.loaded || catalog.modes.includes('plan')
    ? ANTIGRAVITY_PLAN_ADAPTER
    : ANTIGRAVITY_ADAPTER
}

/** Kiro without Plan, for an account that doesn't advertise a `plan` mode. */
const KIRO_ADAPTER_NO_PLAN: KleronAgentAdapter = {
  ...KIRO_ADAPTER,
  capabilities: {
    ...KIRO_ADAPTER.capabilities,
    permissionModes: KIRO_ADAPTER.capabilities.permissionModes?.filter((m) => m !== 'plan')
  }
}

/**
 * Synthesize an AgentConfig per model the Kiro account advertises (`kiro:<model
 * id>`), Kiro's default first. Everything comes from the catalog: effort only
 * where the model advertises Kleron-named levels, images only when Kiro's
 * `initialize` reports them, and Plan only when Kiro has a `plan` mode (until
 * the catalog has `loaded`, Plan stays offered). `cliCommand` is nominal: Kiro
 * has no CLI transport and never runs as a one-shot spawn.
 */
function buildKiroAgents(catalog: KiroCatalog, loaded = true): AgentConfig[] {
  const adapter = !loaded || kiroHasPlanMode(catalog) ? KIRO_ADAPTER : KIRO_ADAPTER_NO_PLAN
  const models = [...catalog.models].sort(
    (a, b) => Number(b.id === catalog.defaultModel) - Number(a.id === catalog.defaultModel)
  )
  return models.map((m) => {
    const efforts = kiroEfforts(m.effortLevels)
    return {
      id: `${KIRO_AGENT_PREFIX}${m.id}`,
      label: m.name,
      model: m.id,
      brand: 'kiro' as const,
      adapter,
      icon: agentBrandIcon('kiro'),
      cliCommand: 'kiro-cli',
      shell: AGENT_SHELL,
      supportsRemoteControl: false,
      supportsResume: true,
      supportsEffort: efforts.length > 0,
      ...(efforts.length ? { validEfforts: efforts } : {}),
      supportsStreamInput: false,
      supportsVision: catalog.image,
      supportsToolUse: true
    }
  })
}

/**
 * The lazy-discovery trigger every agent picker calls when it opens: loads the
 * Antigravity and Kiro catalogs, each guarded against re-fetching what it
 * already has. Discovery stays lazy (both spawn a process); this only
 * centralizes the trigger.
 */
export function ensureLazyCatalogsLoaded(): void {
  useAntigravityModels().ensureModelsLoaded()
  useMuseModels().ensureModelsLoaded()
  useKiroModels().ensureModelsLoaded()
}

/** The capability that gates an agent, or undefined if its brand isn't gated. */
export function agentCapability(agent: AgentConfig): CapabilityId | undefined {
  return agent.brand ? BRAND_CAPABILITY[agent.brand as keyof typeof BRAND_CAPABILITY] : undefined
}

/**
 * Resolve the runtime adapter descriptor for an agent — explicit override
 * first, then by brand. Undefined for brand-less custom agents.
 */
export function adapterOf(
  agent: Pick<AgentConfig, 'brand' | 'adapter'>
): KleronAgentAdapter | undefined {
  return agent.adapter ?? (agent.brand ? getAdapter(agent.brand) : undefined)
}

/**
 * Whether an agent runs over the persistent stream-session pipeline (vs a
 * one-shot PTY spawn): Claude's NDJSON stream, Codex's `exec resume`
 * multi-turn when enabled, HTTP-agentic sessions (Ollama/OpenRouter/Kimi),
 * or brands with no CLI transport (Antigravity). The chat composer's check;
 * `useKickoff` keeps its own narrower gate (Claude and Antigravity only).
 */
export function usesStreamSession(
  agent: AgentConfig | undefined | null,
  settings: Pick<ReturnType<typeof useSettingsStore>, 'get'>
): boolean {
  if (!agent) return false
  if (agent.supportsStreamInput && settings.get('chat.claudeStreamInput')) return true
  // HTTP-agentic brands (Ollama/OpenRouter/Kimi) run on the in-process
  // HttpAgenticSession, which presents the same stream-session surface.
  if (isHttpAgenticBrand(agent.brand)) return true
  // hasNoCliTransport brands (Antigravity) must never fall through to
  // kickoff()'s one-shot terminal spawn — see @shared/adapters.
  if (hasNoCliTransport(agent.brand)) return true
  const adapter = adapterOf(agent)
  // Codex on App Server has no one-shot fallback, so `chat.codexMultiTurn` no longer applies to it.
  if (adapter?.brand === 'openai' && adapter.capabilities.multiTurn === 'stream-session')
    return true
  return adapter?.capabilities.multiTurn === 'resume-exec' && !!settings.get('chat.codexMultiTurn')
}

export interface ResumeSessionResolution {
  sessionId: string
  /** True when reusing the brand's session after switching to another model on the same brand (AH5). */
  nativeModelSwitch: boolean
}

/**
 * Resolve the CLI/session id to resume `agent` with, from a chat thread's
 * session state. `session.sessionIds` is a brand-keyed map (see the
 * `ChatSession.sessionIds` doc in chat.ts); prefer it so a brand switch
 * mid-conversation resumes its own session rather than inheriting whichever
 * brand most recently overwrote the legacy single "last-run" slot
 * (`claudeSessionId`/`agentId`). Falls back to that legacy slot for threads
 * that predate the brand-keyed map.
 *
 * When `sessionIds[brand]` exists for another model of the same brand and the
 * adapter advertises `resumeAcrossModels: true` (AH5), returns that session id
 * with `nativeModelSwitch: true` so the caller can switch models in-place.
 *
 * Shared by `useChatSend.ts` and `useKickoff.ts` so both stream-start paths
 * resume identically — do not reintroduce a second, divergent copy of this check.
 */
export function resumeSessionFor(
  session: { claudeSessionId?: string; agentId?: string; sessionIds?: Record<string, string> },
  agent: Pick<AgentConfig, 'id' | 'brand' | 'adapter'>
): ResumeSessionResolution | undefined {
  const brandSessionId = agent.brand ? session.sessionIds?.[agent.brand] : undefined
  if (brandSessionId) {
    const brandAgentId = session.sessionIds?.[`${agent.brand}AgentId`]
    if (brandAgentId === agent.id) {
      return { sessionId: brandSessionId, nativeModelSwitch: false }
    }
    // Preserve exact legacy single-slot match when the per-brand agent marker is absent.
    if (!brandAgentId && session.agentId === agent.id && session.claudeSessionId) {
      return { sessionId: session.claudeSessionId, nativeModelSwitch: false }
    }
    if (adapterOf(agent)?.capabilities.resumeAcrossModels === true) {
      return { sessionId: brandSessionId, nativeModelSwitch: true }
    }
  }
  if (session.agentId === agent.id && session.claudeSessionId) {
    return { sessionId: session.claudeSessionId, nativeModelSwitch: false }
  }
  return undefined
}

/**
 * `sessionIds` key recording the newest persisted message id already present in
 * `brand`'s native session (spec-mid-chat-agent-handoff AH4, §3.2).
 */
export function syncedMsgKey(brand: string): string {
  return `${brand}SyncedMsgId`
}

/**
 * `sessionIds` key marking a brand's slot as someone else's session to fork
 * rather than continue (Continue in chat, spec-familiar Q6). Cleared once the
 * forked session reports its own id.
 */
export function forkMarkerKey(brand: string): string {
  return `${brand}Fork`
}

/** Whether the session `resumeSessionFor` picks must be forked, not continued. */
export function forkSessionFor(
  session: { sessionIds?: Record<string, string> },
  agent: Pick<AgentConfig, 'brand'>
): boolean {
  return !!agent.brand && session.sessionIds?.[forkMarkerKey(agent.brand)] === '1'
}

/** Delegate-id prefixes (`<prefix>:<model>`) and the catalogue brand each one names. */
const MODEL_ID_PREFIXES: Record<string, AgentBrand> = {
  claude: 'claude',
  codex: 'openai',
  cursor: 'cursor',
  ollama: 'ollama',
  openrouter: 'openrouter',
  'vercel-gateway': 'vercel-gateway',
  kimi: 'kimi',
  antigravity: 'antigravity',
  kiro: 'kiro'
}
const MODEL_ID_PREFIX_RE = /^([a-z-]+):(.+)$/
const CLAUDE_ALIAS_RE = /^(opus|sonnet|haiku|fable)$/
const CLAUDE_FULL_ID_RE = /^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?$/
/** The older shape, version before family: `claude-3-5-sonnet`, `claude-3-opus`. */
const CLAUDE_LEGACY_ID_RE = /^claude-(\d+)(?:-(\d{1,2}))?-(opus|sonnet|haiku|fable)$/

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/**
 * Display name of a model id or alias, or undefined when nothing is known (callers
 * then show the raw id, never a brand name). Pure: pass `useAgentConfig().agents`.
 *
 * Order: exact catalogue match on `agent.model` (the same brand wins a tie), then the
 * id without a `[1m]` suffix and without a trailing `-YYYYMMDD`, then a bare Claude
 * alias (`sonnet` -> "Sonnet"), then a `claude-<family>-<n>-<m>` id the catalogue
 * lags behind (`claude-haiku-5-5` -> "Haiku 5.5", and the older
 * `claude-3-5-sonnet` -> "Sonnet 3.5"). A leading `<brand>:` (delegate ids) is
 * dropped and decides the brand, overriding the `brand` argument.
 */
export function agentModelLabel(
  model: string | null | undefined,
  agents: readonly AgentConfig[],
  brand?: string
): string | undefined {
  let id = displayableModel(model?.trim())
  if (!id) return undefined
  const prefixed = MODEL_ID_PREFIX_RE.exec(id)
  if (prefixed && prefixed[1] in MODEL_ID_PREFIXES) {
    brand = MODEL_ID_PREFIXES[prefixed[1]]
    id = prefixed[2]
  }
  const base = id.replace(/\[1m\]$/i, '')
  const bare = base.replace(/-\d{8}$/, '')
  for (const candidate of new Set([id, base, bare])) {
    const matches = agents.filter((a) => a.model === candidate)
    const hit = matches.find((a) => a.brand === brand) ?? matches[0]
    if (hit) return hit.label
  }
  if (CLAUDE_ALIAS_RE.test(bare)) return capitalize(bare)
  const full = CLAUDE_FULL_ID_RE.exec(bare)
  if (full) return `${capitalize(full[1])} ${full[2]}${full[3] ? `.${full[3]}` : ''}`
  const legacy = CLAUDE_LEGACY_ID_RE.exec(bare)
  if (legacy) return `${capitalize(legacy[3])} ${legacy[1]}${legacy[2] ? `.${legacy[2]}` : ''}`
  return undefined
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useAgentConfig() {
  const capStore = useCapabilitiesStore()
  const settingsStore = useSettingsStore()
  const ollama = useOllamaModels()
  const catalogs = catalogBrands().map((brand) => ({ brand, state: useCatalogModels(brand) }))
  const antigravity = useAntigravityModels()
  const muse = useMuseModels()
  const kiro = useKiroModels()

  const antigravityAdapter = computed(() =>
    antigravityAdapterFor({
      loaded: antigravity.models.value.length > 0,
      modes: antigravity.modes.value
    })
  )

  const baseAgents = computed<AgentConfig[]>(() => {
    const models = capStore.codexModels
    if (!models?.length) return PHASE1_AGENTS
    const template = PHASE1_AGENTS.find((a) => a.brand === 'openai')!
    const discovered = models.map(({ model, label, efforts }) => ({
      ...template,
      model,
      label,
      id: 'codex-' + model,
      validEfforts: efforts,
      supportsEffort: efforts.length > 0,
      capability: getOpenAIModelCapability(model),
      supportsVision: codexNativeImages(model),
      supportsResume: getOpenAIModelCapability(model)?.supportsResume ?? true
    }))
    return [...PHASE1_AGENTS.filter((a) => !discovered.some((m) => m.id === a.id)), ...discovered]
  })

  // Full list — kept UNFILTERED so getAgentById and persisted ids still resolve
  // even when a brand's CLI is missing (it renders disabled, not removed).
  const agents = computed(() => {
    return [
      ...baseAgents.value,
      ...buildMuseAgents(muse.models.value),
      ...buildOllamaAgents(ollama.installed.value),
      ...catalogs.flatMap((c) => buildCatalogAgents(c.brand, c.state.models.value)),
      ...buildAntigravityAgents(antigravity.models.value, antigravityAdapter.value),
      ...buildKiroAgents(kiro.catalog.value)
    ]
  })

  /**
   * Whether an agent's gating CLI is detected (fails open before detection).
   * Antigravity also needs its opt-in, so a restored Antigravity selection
   * falls back to a runnable agent while it's off.
   */
  function isAgentAvailable(agent: AgentConfig): boolean {
    if (
      agent.brand === 'openai' &&
      capStore.codexModels?.length &&
      !capStore.codexModels.some((m) => m.model === agent.model)
    )
      return false
    if (agent.brand === 'antigravity' && !antigravity.enabled.value) return false
    const cap = agentCapability(agent)
    return !cap || capStore.isAvailable(cap)
  }

  const availableAgents = computed(() => agents.value.filter(isAgentAvailable))

  // First *available* agent — prefer user's configured defaultModel from settings
  // if available, else first non-metered available agent, falling back to the static head.
  const defaultAgent = computed(() => {
    const configuredId = settingsStore.get('chat.defaultModel') as string | undefined
    if (configuredId) {
      const configured = availableAgents.value.find((a) => a.id === configuredId)
      if (configured) return configured
    }
    const nonMetered = availableAgents.value.find((a) => !a.metered)
    return nonMetered ?? availableAgents.value[0] ?? PHASE1_AGENTS[0]
  })

  function getAgentById(id: string): AgentConfig | undefined {
    const found = agents.value.find((a) => a.id === id)
    if (found) return found

    // If an Antigravity agent was requested but dynamic discovery hasn't completed yet
    // (or models.value is still empty), synthesize a provisional agent rather than
    // returning undefined. This prevents chatStore reload / watcher from clobbering
    // the user's Antigravity selection to a fallback CLI agent.
    if (id.startsWith(ANTIGRAVITY_AGENT_PREFIX)) {
      const modelKey = id.slice(ANTIGRAVITY_AGENT_PREFIX.length)
      return buildAntigravityAgents(
        [{ key: modelKey, displayName: modelKey }],
        antigravityAdapter.value
      )[0]
    }

    // Same provisional synthesis for a restored Muse selection the loaded
    // catalog (or the static fallback) doesn't list: the agent id is the
    // model id, and the ACP session falls back to Muse's default model
    // when it no longer offers it (chat's forgiving behavior, unchanged).
    if (id.startsWith('muse-')) {
      return buildMuseAgents([{ key: id, displayName: id }])[0]
    }

    // Same for Kiro, but only until its catalog lists models: after that an
    // unknown model is stale, and `kiroFallbackFor` decides what replaces it.
    if (id.startsWith(KIRO_AGENT_PREFIX) && kiro.catalog.value.models.length === 0) {
      const model = id.slice(KIRO_AGENT_PREFIX.length)
      const provisional = {
        ...kiro.catalog.value,
        models: [{ id: model, name: model, effortLevels: [] }]
      }
      return buildKiroAgents(provisional, false)[0]
    }

    return undefined
  }

  /**
   * The Kiro agent to use in place of a stale Kiro selection: Kiro's default
   * model, keeping the brand. Undefined when `id` isn't a Kiro agent, is still
   * advertised, or the catalog lists no models yet.
   */
  function kiroFallbackFor(id: string | null | undefined): AgentConfig | undefined {
    if (!id?.startsWith(KIRO_AGENT_PREFIX)) return undefined
    const kiroAgents = agents.value.filter((a) => a.brand === 'kiro')
    if (!kiroAgents.length || kiroAgents.some((a) => a.id === id)) return undefined
    return kiroAgents[0]
  }

  /** `agentModelLabel` over this instance's catalogue. */
  function modelLabel(model: string | null | undefined, brand?: string): string | undefined {
    return agentModelLabel(model, agents.value, brand)
  }

  return {
    agents,
    availableAgents,
    defaultAgent,
    isAgentAvailable,
    getAgentById,
    kiroFallbackFor,
    modelLabel
  }
}

export function supportsInlineImages(agent: AgentConfig): boolean {
  return (agent.brand === 'claude' || agent.brand === 'openai') && !!agent.supportsVision
}
