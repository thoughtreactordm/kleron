/**
 * The shared ACP helpers bound to Kiro's dialect, for the Kiro tests only.
 * Production code passes `KIRO_DIALECT` / `KIRO_PERMISSION_DIALECT` to the
 * shared `../../acp/*` functions directly.
 */
import type { ToolCallUpdate } from '@agentclientprotocol/sdk'
import type { PermissionHandler } from '../../../../shared/permissions'
import {
  createAcpEventState,
  normalizeAcpUpdate,
  peekAcpToolCall,
  settleAcpTurn,
  type AcpEvent,
  type AcpEventState,
  type AcpToolCall,
  type AcpUpdate
} from '../../acp/events'
import {
  AcpPermissions,
  acpGateAllowed,
  acpHandlerDecide,
  acpPermissionResponse,
  acpPolicyDenial,
  acpPolicyRequestPrefix,
  type AcpDecide,
  type AcpPermissionMeta,
  type AcpPermissionsOptions
} from '../../acp/permissions'
import { KIRO_DIALECT, KIRO_PERMISSION_DIALECT } from '../dialect'

export type KiroUpdate = AcpUpdate
export type KiroEvent = AcpEvent
export type KiroEventState = AcpEventState
export type KiroDecide = AcpDecide

export const createKiroEventState = createAcpEventState

export function normalizeKiroUpdate(
  update: AcpUpdate,
  state: AcpEventState,
  ctx: { cwd: string }
): AcpEvent[] {
  return normalizeAcpUpdate(update, state, { ...ctx, dialect: KIRO_DIALECT })
}

export function settleKiroTurn(state: AcpEventState): AcpEvent[] {
  return settleAcpTurn(state, { cwd: '', dialect: KIRO_DIALECT })
}

export function peekKiroToolCall(state: AcpEventState, patch: ToolCallUpdate): AcpToolCall {
  return peekAcpToolCall(state, patch, { cwd: '', dialect: KIRO_DIALECT })
}

export const KIRO_POLICY_REQUEST_PREFIX = acpPolicyRequestPrefix(KIRO_PERMISSION_DIALECT)
export const kiroGateAllowed: AcpDecide = acpGateAllowed('kiro')
export const kiroPermissionResponse = acpPermissionResponse

export function kiroHandlerDecide(handler: PermissionHandler): AcpDecide {
  return acpHandlerDecide(handler, 'kiro')
}

export function kiroPolicyDenial(
  call: AcpToolCall,
  meta: Partial<AcpPermissionMeta> | undefined,
  roots: readonly string[]
): string | null {
  return acpPolicyDenial(call, meta, roots, { dialect: KIRO_PERMISSION_DIALECT })
}

export class KiroPermissions extends AcpPermissions {
  constructor(opts: Omit<AcpPermissionsOptions, 'dialect'>) {
    super({ ...opts, dialect: KIRO_PERMISSION_DIALECT })
  }
}
