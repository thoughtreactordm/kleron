/**
 * The Kleron MCP bridge for a chat session: issued once when the session
 * starts, released when it ends. One place for the enable check, the
 * stream-session transport and the per-brand injection, shared by the CLI
 * sessions (`ClaudeStreamSession`, `PerTurnCliSession`) and the ACP ones
 * (Kiro, Antigravity).
 */
import { getAdapter } from '../../shared/adapters'
import type { AgentBrand, KleronMcpEndpoint } from '../../shared/adapters/types'
import type { AcpMcpAttachment } from '../adapters/acp/chatProfile'
import { kleronMcpService } from './KleronMcpService'
import { settingsService } from './SettingsService'

export interface SessionMcpOpts {
  conversationId: string
  brand: AgentBrand
  agentLabel: string
  terminalId: string
  projectRoot?: string
  cwd: string
}

/** A CLI session's bridge: the endpoint, plus the argv and env that attach it. */
export interface CliSessionMcp {
  endpoint: KleronMcpEndpoint
  args: string[]
  env: Record<string, string> | undefined
}

/** Issue the session's bridge, or null when Kleron MCP is turned off. */
async function issue(opts: SessionMcpOpts): Promise<KleronMcpEndpoint | null> {
  if (!settingsService.get('agents.mcp.enabled')) return null
  return kleronMcpService.issueSession({ ...opts, transport: 'stream-session' })
}

/**
 * Bind a CLI session's bridge through its brand's MCP injection. Best-effort:
 * a bridge failure must never block the chat session itself, so it is handed
 * to `onError` and the session runs without Kleron's tools.
 */
export async function bindCliSessionMcp(
  opts: SessionMcpOpts,
  onError: (err: unknown) => void
): Promise<CliSessionMcp | null> {
  try {
    const endpoint = await issue(opts)
    if (!endpoint) return null
    const { mcpInjection } = getAdapter(opts.brand)
    return {
      endpoint,
      args: mcpInjection.buildArgs(endpoint),
      env: mcpInjection.buildEnv?.(endpoint)
    }
  } catch (err) {
    onError(err)
    return null
  }
}

/**
 * Bind an ACP session's bridge, declared per process as an HTTP MCP server
 * named `kleron` and released by token when that process goes.
 */
export async function bindAcpSessionMcp(opts: SessionMcpOpts): Promise<AcpMcpAttachment | null> {
  const endpoint = await issue(opts)
  if (!endpoint) return null
  const extraServers = (endpoint.widgetServers ?? []).map((ws) => ({
    type: 'http' as const,
    name: ws.serverName,
    url: ws.url,
    headers: []
  }))
  return {
    server: { type: 'http', name: 'kleron', url: endpoint.url, headers: [] },
    ...(extraServers.length > 0 ? { extraServers } : {}),
    release: () => kleronMcpService.revoke(endpoint.sessionToken)
  }
}

/**
 * The session ended for good: revoke every bridge it holds AND drop its
 * per-conversation tool state (bound card, task counter, preview grants,
 * delegate jobs).
 */
export function releaseSessionMcp(conversationId: string): void {
  kleronMcpService.revokeByConversation(conversationId)
}
