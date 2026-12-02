/**
 * Kiro's dialect of ACP: what `_meta.kiro` adds to the shared ACP event
 * normalization (`../acp/events`, KIRO-3) and permission bridge
 * (`../acp/permissions`, KIRO-5).
 *
 * - **Events**: MCP calls name their server in `_meta.kiro.serverName` (the
 *   title is then `@<server>/<tool>`), and `session_info_update`s carry Kiro's
 *   context and credit usage.
 * - **Permissions**: requests carry `_meta.kiro` (the shell `command` that
 *   `terminal/create` repeats, the MCP consent and identity, the turn review),
 *   and a call to Kleron's own server is an `mcp` consent whose identity and
 *   title (`@<server>/<tool>`) both name it. Kiro owns the server namespace, so
 *   a user's own server can't share the name Kleron declared.
 */
import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { AcpEvent, AcpEventDialect, AcpToolCall } from '../acp/events'
import type { AcpPermissionDialect, AcpPermissionMeta } from '../acp/permissions'
import { kiroMeta, type KiroInfoMeta, type KiroPermissionMeta, type KiroToolMeta } from './types'

export const KIRO_DIALECT: AcpEventDialect = {
  agentName: 'Kiro',
  usageSource: 'kiro',
  patchToolCall(call: AcpToolCall, update: ToolCallUpdate): void {
    const serverName = kiroMeta<KiroToolMeta>(update)?.serverName
    if (typeof serverName === 'string') call.serverName = serverName
  },
  infoKind: (update) => kiroMeta<KiroInfoMeta>(update)?.kind,
  info(update, state): AcpEvent[] {
    const kiro = kiroMeta<KiroInfoMeta>(update)
    if (kiro?.kind === 'context_usage') {
      const pct = kiro.contextUsage?.usagePercentage
      if (typeof pct === 'number' && Number.isFinite(pct)) {
        return [
          {
            type: 'agent:usage',
            message: 'usage snapshot',
            usageSource: 'kiro',
            contextPercentUsed: pct
          }
        ]
      }
    } else if (kiro?.kind === 'turn_completion') {
      state.turnsCompleted++
      const billed = (kiro.promptTurnSummaries ?? []).filter(
        (s) => typeof s.usage === 'number' && Number.isFinite(s.usage)
      )
      const turnCredits = billed.reduce((sum, s) => sum + (s.usage ?? 0), 0)
      state.creditsUsed += turnCredits
      return [
        {
          type: 'agent:usage',
          message: 'usage snapshot',
          usageSource: 'kiro',
          turnCount: state.turnsCompleted,
          ...(billed.length && {
            turnCreditsUsed: turnCredits,
            creditsUsed: state.creditsUsed,
            creditUnit: billed[0].unitPlural ?? 'credits'
          })
        }
      ]
    }
    return []
  }
}

type Meta = Partial<AcpPermissionMeta> | undefined

/** True for a call to Kleron's own MCP server `server` (see the file comment). */
export function isKleronMcpCall(
  call: AcpToolCall,
  meta: Meta,
  server: string | undefined
): boolean {
  return (
    !!server &&
    meta?.consent?.capability === 'mcp' &&
    meta.mcpTool?.identity?.serverName === server &&
    !!call.title?.startsWith(`@${server}/`)
  )
}

export const KIRO_PERMISSION_DIALECT: AcpPermissionDialect = {
  ...KIRO_DIALECT,
  id: 'kiro',
  permissionMeta: (params) => kiroMeta<KiroPermissionMeta>(params),
  isOwnMcpCall: isKleronMcpCall
}
