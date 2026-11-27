/**
 * Kiro's side of the shared ACP permission bridge (`../acp/permissions`,
 * KIRO-5): its requests carry `_meta.kiro` (the shell `command` that
 * `terminal/create` repeats, the MCP consent and identity, the turn review),
 * and a call to Kleron's own server is an `mcp` consent whose identity and
 * title (`@<server>/<tool>`) both name it. Kiro owns the server namespace, so a
 * user's own server can't share the name Kleron declared.
 *
 * The `kiro*` names are the shared ones bound to Kiro, kept for its callers
 * and tests.
 */
import type { PermissionHandler } from '../../../shared/permissions'
import {
  AcpPermissions,
  acpGateAllowed,
  acpGateCalls,
  acpHandlerDecide,
  acpPermissionResponse,
  acpPolicyDenial,
  acpPolicyRequestPrefix,
  type AcpDecide,
  type AcpPermissionDialect,
  type AcpPermissionMeta,
  type AcpPermissionsOptions
} from '../acp/permissions'
import { KIRO_DIALECT, type KiroToolCall } from './events'
import { kiroMeta, type KiroPermissionMeta } from './types'

type Meta = Partial<AcpPermissionMeta> | undefined

/** True for a call to Kleron's own MCP server `server` (see the file comment). */
export function isKleronMcpCall(
  call: KiroToolCall,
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

const ctx = { dialect: KIRO_PERMISSION_DIALECT }

/** Request ids of display-only policy cards; a reply to one is a no-op. */
export const KIRO_POLICY_REQUEST_PREFIX = acpPolicyRequestPrefix(KIRO_PERMISSION_DIALECT)

export type KiroDecide = AcpDecide
export type KiroPermissionsOptions = Omit<AcpPermissionsOptions, 'dialect'>

export const kiroGateAllowed: KiroDecide = acpGateAllowed('kiro')
export const kiroPermissionResponse = acpPermissionResponse

export function kiroHandlerDecide(handler: PermissionHandler): KiroDecide {
  return acpHandlerDecide(handler, 'kiro')
}

export function kiroGateCalls(
  call: KiroToolCall,
  meta: Meta,
  cwd: string
): ReturnType<typeof acpGateCalls> {
  return acpGateCalls(call, meta, cwd, ctx)
}

export function kiroPolicyDenial(
  call: KiroToolCall,
  meta: Meta,
  roots: readonly string[]
): string | null {
  return acpPolicyDenial(call, meta, roots, ctx)
}

export class KiroPermissions extends AcpPermissions {
  constructor(opts: KiroPermissionsOptions) {
    super({ ...opts, dialect: KIRO_PERMISSION_DIALECT })
  }
}
