// The Kleron MCP bridge for a chat session: issued once when it starts, released when it ends.
// Shared by the CLI and ACP sessions.
import { serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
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

export interface CliSessionMcp {
  endpoint: KleronMcpEndpoint
  args: string[]
  env: Record<string, string> | undefined
}

async function issue(opts: SessionMcpOpts): Promise<KleronMcpEndpoint | null> {
  if (!settingsService.get('agents.mcp.enabled')) return null
  return kleronMcpService.issueSession({ ...opts, transport: 'stream-session' })
}

/**
 * Bind a CLI session's bridge through its brand's MCP injection. Best-effort: a bridge failure
 * must never block the chat session itself, so it is handed to `onError` and the session runs
 * without Kleron's tools.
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
    recordDiagnostic({
      level: 'warn',
      tag: 'mcp:session-bind',
      msg: 'binding a CLI session MCP bridge failed; the session runs without tools',
      data: { brand: opts.brand, conversationId: opts.conversationId, error: serializeError(err) }
    })
    onError(err)
    return null
  }
}

export async function bindAcpSessionMcp(opts: SessionMcpOpts): Promise<AcpMcpAttachment | null> {
  let endpoint: KleronMcpEndpoint | null
  try {
    endpoint = await issue(opts)
  } catch (err) {
    recordDiagnostic({
      level: 'warn',
      tag: 'mcp:session-bind',
      msg: 'issuing an ACP session MCP bridge failed',
      data: { brand: opts.brand, conversationId: opts.conversationId, error: serializeError(err) }
    })
    throw err
  }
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

export function releaseSessionMcp(conversationId: string): void {
  kleronMcpService.revokeByConversation(conversationId)
}
