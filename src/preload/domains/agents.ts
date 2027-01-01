import { invokeIpc, sendIpc, onIpc } from '../ipc'
import type { AgentBrand } from '@shared/adapters/types'
import type { RunPricingRequest } from '@shared/agents/runCost'
import type { EvalChoices, EvalProgress, EvalResult, LedgerTrust } from '@shared/catalog/types'
import type { AbRunRecord } from '@shared/ollamaHwfit'
import type { TierLadder } from '@shared/delegate/route'
import type { KiroCatalogResult } from '@shared/kiroCatalog'
import type { OllamaPullProgress } from '@shared/ollamaRegistry'
import type { ProviderUsageSnapshot } from '@shared/providerUsage'

export const agentsApi = {
  // Delegator router settings: ladder row status and "Suggest from catalog".
  delegatorLadderStatus: (ladder: TierLadder) => invokeIpc('delegator:ladderStatus', ladder),
  delegatorSuggestLadder: () => invokeIpc('delegator:suggestLadder'),
  // Gemini models an API key or Vertex `agy acp` session lists; [] without one.
  delegatorGeminiModels: () => invokeIpc('delegator:geminiModels'),
  // A chat title from the chat brand's cheapest model, when no Ollama model can name it; null when none.
  chatTitleFromModel: (input: { brand: string; text: string }) =>
    invokeIpc('chat:titleFromModel', input),

  // MCP library (configured servers available to agents)
  mcpLibraryList: () => invokeIpc('mcpLibrary:list'),

  ollamaGenerate: (prompt: string, model: string, format?: 'json', images?: string[]) =>
    invokeIpc('ollama:generate', { prompt, model, format, images }),
  ollamaListModels: () => invokeIpc('ollama:listModels'),
  ollamaModelCapabilities: (model: string) => invokeIpc('ollama:modelCapabilities', { model }),
  // Ollama models (install / update / delete / detect)
  ollamaPull: (model: string, overrideToken?: string) =>
    invokeIpc('ollama:pull', { model, overrideToken }),
  ollamaPullAbort: (model: string) => sendIpc('ollama:pullAbort', { model }),
  onOllamaPullProgress: (callback: (payload: OllamaPullProgress) => void): (() => void) =>
    onIpc('ollama:pullProgress', callback),
  ollamaDelete: (model: string) => invokeIpc('ollama:delete', { model }),
  ollamaDetect: () => invokeIpc('ollama:detect'),
  // Provider usage (plan windows + credits per agent brand, for the chat HUD)
  usageGet: (brand: AgentBrand) => invokeIpc('usage:get', brand),
  usageGetAll: () => invokeIpc('usage:getAll'),
  usageRefresh: (brand: AgentBrand) => invokeIpc('usage:refresh', brand),
  usageActivity: (brand: AgentBrand) => invokeIpc('usage:activity', brand),
  usageProbeSignIn: () => invokeIpc('usage:probeSignIn'),
  usageSetBackground: (brands: AgentBrand[]) => invokeIpc('usage:background', brands),
  onUsageUpdate: (callback: (snapshot: ProviderUsageSnapshot) => void): (() => void) =>
    onIpc('usage:update', callback),
  ollamaInstallCommand: () => invokeIpc('ollama:installCommand'),
  ollamaOpenExternal: (url: string) => invokeIpc('ollama:openExternal', url),
  ollamaCatalogList: (force?: boolean) => invokeIpc('ollama:catalogList', force),
  ollamaCatalogPullPreview: (model: string) => invokeIpc('ollama:catalogPullPreview', { model }),
  ollamaLedgerTrust: (model: string, trust: LedgerTrust, digest?: string) =>
    invokeIpc('ollama:ledgerTrust', { model, trust, digest }),
  ollamaEvalCyclePlan: (choices: EvalChoices) => invokeIpc('ollama:evalCyclePlan', choices),
  ollamaEvalCycleStart: (payload: EvalChoices & { runId: string }) =>
    invokeIpc('ollama:evalCycleStart', payload),
  ollamaEvalCycleAbort: (runId: string) => sendIpc('ollama:evalCycleAbort', { runId }),
  ollamaEvalCycleActive: () => invokeIpc('ollama:evalCycleActive'),
  onOllamaEvalCycleProgress: (callback: (payload: EvalProgress) => void): (() => void) =>
    onIpc('ollama:evalCycleProgress', callback),
  onOllamaEvalCycleDone: (
    callback: (payload: { runId: string; result: EvalResult | null; error?: string }) => void
  ): (() => void) => onIpc('ollama:evalCycleDone', callback),
  ollamaHwfit: () => invokeIpc('ollama:hwfit'),
  ollamaAbRun: (payload: {
    runId: string
    cells: Array<{ model: string; numCtx?: number; think?: 'off' | 'on' | 'default' }>
    tasks: Array<{
      id: string
      prompt: string
      system?: string
      expectTool?: string
      expectText?: string
    }>
    blind?: boolean
  }) => invokeIpc('ollama:abRun', payload),
  ollamaAbAbort: (runId: string) => sendIpc('ollama:abAbort', { runId }),
  ollamaAbActive: () => invokeIpc('ollama:abActive'),
  onOllamaAbProgress: (
    callback: (payload: { runId: string; cellIndex: number; taskId: string; done: boolean }) => void
  ): (() => void) => onIpc('ollama:abProgress', callback),
  onOllamaAbDone: (
    callback: (payload: {
      runId: string
      record: AbRunRecord | null
      saved: boolean
      error?: string
    }) => void
  ): (() => void) => onIpc('ollama:abDone', callback),
  ollamaAbList: () => invokeIpc('ollama:abList'),
  ollamaAbRead: (runId: string) => invokeIpc('ollama:abRead', { runId }),
  ollamaAbExport: (runId: string, overwrite?: boolean) =>
    invokeIpc('ollama:abExport', { runId, overwrite }),

  // HTTP-agentic provider catalog (OpenRouter, …) — key-gated; NOT_CONFIGURED when unset.
  httpAgenticListModels: (brand: AgentBrand, force?: boolean) =>
    invokeIpc('httpAgentic:listModels', brand, force ? { force: true } : undefined),
  // Catalog prices for agent runs' estimated cost, keyed by `runPricingKey`.
  httpAgenticRunPricing: (reqs: RunPricingRequest[]) => invokeIpc('httpAgentic:runPricing', reqs),

  // Antigravity model catalog: a short `agy acp` session on the configured sign-in.
  antigravityListModels: (force?: boolean) => invokeIpc('antigravity:listModels', force === true),
  antigravityIsInstalled: () => invokeIpc('antigravity:isInstalled'),
  // Muse model catalog: a short `muse acp` session on Muse's own login.
  museListModels: (force?: boolean) => invokeIpc('muse:listModels', force === true),
  museFolderToTrust: (conversationId: string) =>
    invokeIpc('muse:folderToTrust', { conversationId }),
  museTrustFolder: (conversationId: string, shownFolder: string) =>
    invokeIpc('muse:trustFolder', { conversationId, shownFolder }),
  museUntrustFolder: (folder: string) => invokeIpc('muse:untrustFolder', { folder }),

  // Kiro model/mode catalog — discovered through a throwaway ACP session in
  // main and kept current by live sessions (`kiro:catalogChanged`).
  kiroListModels: (force?: boolean) => invokeIpc('kiro:listModels', force === true),
  onKiroCatalogChanged: (callback: (result: KiroCatalogResult) => void): (() => void) =>
    onIpc('kiro:catalogChanged', callback),

  kleronMcpIssueSession: (opts: {
    conversationId: string
    brand: AgentBrand
    agentLabel?: string
    transport?: 'one-shot' | 'stream-session'
    terminalId?: string
    wantsConfigFile?: boolean
  }) => invokeIpc('kleronMcp:issueSession', opts),
  kleronMcpBindTerminal: (sessionToken: string, terminalId: string) =>
    invokeIpc('kleronMcp:bindTerminal', sessionToken, terminalId),
  kleronMcpRevokeByConversation: (conversationId: string) =>
    invokeIpc('kleronMcp:revokeByConversation', conversationId),
  kleronMcpStatus: () => invokeIpc('kleronMcp:status'),
  kleronMcpRestart: () => invokeIpc('kleronMcp:restart'),
  onKleronMcpInteractionCancelled: (
    callback: (payload: { conversationId: string; requestId: string }) => void
  ): (() => void) => onIpc('kleronMcp:interaction-cancelled', callback)
}
