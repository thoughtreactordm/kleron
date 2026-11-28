/**
 * Kiro's dialect of ACP (KIRO-3): what `_meta.kiro` adds to the shared
 * ACP-to-StreamEvent normalization in `../acp/events`. MCP calls name their
 * server in `_meta.kiro.serverName` (the title is then `@<server>/<tool>`), and
 * `session_info_update`s carry Kiro's context and credit usage.
 *
 * The `kiro*` names are the shared functions bound to this dialect, kept for
 * Kiro's callers and tests.
 */
import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import {
  acpConfigOptions,
  acpToolDisplay,
  createAcpEventState,
  displayPath,
  normalizeAcpUpdate,
  peekAcpToolCall,
  settleAcpTurn,
  type AcpEvent,
  type AcpEventContext,
  type AcpEventDialect,
  type AcpEventState,
  type AcpToolCall,
  type AcpUpdate
} from '../acp/events'
import { kiroMeta, type KiroInfoMeta, type KiroToolMeta } from './types'

export type KiroUpdate = AcpUpdate
export type KiroEvent = AcpEvent
export type KiroToolCall = AcpToolCall
export type KiroEventState = AcpEventState
export type KiroEventContext = Pick<AcpEventContext, 'cwd'>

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

const withKiro = (ctx: KiroEventContext): AcpEventContext => ({ ...ctx, dialect: KIRO_DIALECT })

export const createKiroEventState = createAcpEventState
export const kiroConfigOptions = acpConfigOptions
export { displayPath }

export function normalizeKiroUpdate(
  update: KiroUpdate,
  state: KiroEventState,
  ctx: KiroEventContext
): KiroEvent[] {
  return normalizeAcpUpdate(update, state, withKiro(ctx))
}

export function settleKiroTurn(state: KiroEventState): KiroEvent[] {
  return settleAcpTurn(state, withKiro({ cwd: '' }))
}

export function peekKiroToolCall(state: KiroEventState, patch: ToolCallUpdate): KiroToolCall {
  return peekAcpToolCall(state, patch, withKiro({ cwd: '' }))
}

export function kiroToolDisplay(
  call: KiroToolCall,
  ctx: KiroEventContext
): ReturnType<typeof acpToolDisplay> {
  return acpToolDisplay(call, withKiro(ctx))
}
