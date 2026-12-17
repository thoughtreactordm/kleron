import { invokeIpc, sendIpc, onIpc } from '../ipc'
import type { AgentBrand } from '@shared/adapters/types'
import type { RunPricingRequest } from '@shared/agents/runCost'
import type { TierLadder } from '@shared/delegate/route'
import type { KiroCatalogResult } from '@shared/kiroCatalog'
import type { OllamaPullProgress } from '@shared/ollamaRegistry'
import type { ProviderUsageSnapshot } from '@shared/providerUsage'

export const agentsApi = {
  // Delegator router settings (WS23-11): ladder row status + "Suggest from catalog".
  delegatorLadderStatus: (ladder: TierLadder) => invokeIpc('delegator:ladderStatus', ladder),
  delegatorSuggestLadder: () => invokeIpc('delegator:suggestLadder'),
  // Gemini models an API key or Vertex `agy acp` session lists (WS40-3); [] without one.
  delegatorGeminiModels: () => invokeIpc('delegator:geminiModels'),
  // A chat title from the chat brand's cheapest model, when no Ollama model can name it; null when none.
  chatTitleFromModel: (input: { brand: string; text: string }) =>
    invokeIpc('chat:titleFromModel', input),

  // MCP library (configured servers available to agents)
  mcpLibraryList: () => invokeIpc('mcpLibrary:list'),

  // Ollama IPC (OLLA-01)
  ollamaGenerate: (prompt: string, model: string, format?: 'json', images?: string[]) =>
    invokeIpc('ollama:generate', { prompt, model, format, images }),
  ollamaChat: (
    messages: Array<{ role: string; content: string }>,
    model: string,
    format?: 'json'
  ) => invokeIpc('ollama:chat', { messages, model, format }),
  ollamaChatStream: (
    sessionId: string,
    messages: Array<{ role: string; content: string }>,
    model: string,
    numCtx?: number
  ) => invokeIpc('ollama:chatStream', { sessionId, messages, model, numCtx }),
  ollamaChatAbort: (sessionId: string) => sendIpc('ollama:chatAbort', { sessionId }),
  onOllamaChatToken: (
    callback: (payload: { sessionId: string; token: string; done?: boolean }) => void
  ): (() => void) => onIpc('ollama:chatToken', callback),
  ollamaListModels: () => invokeIpc('ollama:listModels'),
  ollamaModelCapabilities: (model: string) => invokeIpc('ollama:modelCapabilities', { model }),
  // Ollama models (install / update / delete / detect)
  ollamaPull: (model: string) => invokeIpc('ollama:pull', { model }),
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
  museIsInstalled: () => invokeIpc('muse:isInstalled'),

  // Kiro model/mode catalog — discovered through a throwaway ACP session in
  // main and kept current by live sessions (`kiro:catalogChanged`).
  kiroListModels: (force?: boolean) => invokeIpc('kiro:listModels', force === true),
  onKiroCatalogChanged: (callback: (result: KiroCatalogResult) => void): (() => void) =>
    onIpc('kiro:catalogChanged', callback),

  // Kleron MCP bridge (0.9 — runtime adapter)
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
  kleronMcpIsInteractionDetached: (requestId: string) =>
    invokeIpc('kleronMcp:isInteractionDetached', requestId),
  kleronMcpStatus: () => invokeIpc('kleronMcp:status'),
  kleronMcpRestart: () => invokeIpc('kleronMcp:restart'),
  onKleronMcpInteractionCancelled: (
    callback: (payload: { conversationId: string; requestId: string }) => void
  ): (() => void) => onIpc('kleronMcp:interaction-cancelled', callback)
}
