// gate.ts — the capability/settings inputs each Kleron tool's `gate` consults,
// and the named predicates the domain files register tools with. Both consumers
// (the MCP server and the http catalog) build the input here so they gate
// identically.

import { settingsService } from '../services/SettingsService'
import { exposesKleronTaskTools } from './taskToolPolicy'
import { exposesRoutePreviewTool } from './delegatorToolPolicy'
import type { AdapterCapabilities } from '../../shared/adapters/types'

// ── Gating ───────────────────────────────────────────────────────────────────

/** The capability/settings inputs each tool's `gate` predicate consults. */
export interface KleronToolGateInput {
  /** Brand ships native AskUserQuestion/Task* tools (skip the parity verbs). */
  nativeInteractionTools: boolean
  /**
   * 'stream-session' = persistent transport (Claude stream / the http loop);
   * 'one-shot' = single PTY spawn. Blocking interaction tools only flow on
   * stream sessions. The http-agentic loop is always 'stream-session'.
   */
  transport: 'one-shot' | 'stream-session'
  planFlow: AdapterCapabilities['planFlow']
  /** Where the brand's in-chat task list comes from; own-stream sources hide kleron_task_*. */
  taskSource: AdapterCapabilities['taskSource']
  planFlowEnabled: boolean
  kanbanEnabled: boolean
  workstreamsEnabled: boolean
  wikiEnabled: boolean
  delegatorEnabled: boolean
  /** Smart routing on (agents.delegator.router.enabled). */
  routerEnabled: boolean
  /** Expose the diagnostic kleron_delegate_route tool. */
  routePreviewToolEnabled: boolean
  artifactsEnabled: boolean
  /** Let agents observe/drive the live preview (navigate/screenshot/console). */
  previewControlEnabled: boolean
  /** Let agents run arbitrary JS in the preview (kleron_preview_evaluate). */
  previewAllowEvaluate: boolean
  /** Let agents click/type/scroll in the preview (kleron_preview_click/type/scroll). */
  previewAllowInput: boolean
}

export function safeBool(
  key: Parameters<typeof settingsService.get>[0],
  fallback: boolean
): boolean {
  try {
    return settingsService.get(key) as boolean
  } catch {
    return fallback
  }
}

/**
 * Build the gate input from the brand-specific bits the caller knows, reading the
 * feature toggles from settings (with the same defaults the former
 * KleronMcpService used). Shared so the MCP server and the http catalog gate
 * identically.
 */
export function kleronToolGateInput(opts: {
  nativeInteractionTools: boolean
  transport: 'one-shot' | 'stream-session'
  planFlow: AdapterCapabilities['planFlow']
  taskSource: AdapterCapabilities['taskSource']
}): KleronToolGateInput {
  return {
    ...opts,
    planFlowEnabled: safeBool('agents.planFlow.enabled', true),
    kanbanEnabled: safeBool('kanban.enabled', true),
    workstreamsEnabled: safeBool('workstreams.enabled', false),
    wikiEnabled: safeBool('wiki.enabled', true),
    delegatorEnabled: safeBool('agents.delegator.enabled', false),
    routerEnabled: safeBool('agents.delegator.router.enabled', false),
    routePreviewToolEnabled: safeBool('agents.delegator.router.exposePreviewTool', false),
    artifactsEnabled: safeBool('artifacts.enabled', true),
    previewControlEnabled: safeBool('agents.preview.control', true),
    previewAllowEvaluate: safeBool('agents.preview.allowEvaluate', false),
    previewAllowInput: safeBool('agents.preview.allowInput', false)
  }
}

// Gate predicates (named for readability at the registration sites).
export const gateKanban = (g: KleronToolGateInput): boolean => g.kanbanEnabled
export const gateWorkstreams = (g: KleronToolGateInput): boolean =>
  g.kanbanEnabled && g.workstreamsEnabled
export const gateWiki = (g: KleronToolGateInput): boolean => g.wikiEnabled
export const gateAlways = (): boolean => true
export const gateAskUser = (g: KleronToolGateInput): boolean =>
  !(g.nativeInteractionTools && g.transport === 'stream-session')
export const gateTaskTools = (g: KleronToolGateInput): boolean => exposesKleronTaskTools(g)
export const gateProposePlan = (g: KleronToolGateInput): boolean =>
  g.planFlow === 'emulated' && g.planFlowEnabled && g.transport === 'stream-session'
export const gateDelegator = (g: KleronToolGateInput): boolean => g.delegatorEnabled
export const gateRoutePreview = (g: KleronToolGateInput): boolean => exposesRoutePreviewTool(g)
export const gatePreviewControl = (g: KleronToolGateInput): boolean => g.previewControlEnabled
export const gatePreviewEvaluate = (g: KleronToolGateInput): boolean =>
  g.previewControlEnabled && g.previewAllowEvaluate
export const gatePreviewInput = (g: KleronToolGateInput): boolean =>
  g.previewControlEnabled && g.previewAllowInput
export const gateArtifacts = (g: KleronToolGateInput): boolean => g.artifactsEnabled
