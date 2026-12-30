/**
 * What a remote device is allowed to believe and to ask for, beyond the channel
 * allowlist (spec-kleron-remote D15, §4).
 *
 * The allowlist answers "may this device call this channel". This module
 * answers the two questions it can't:
 *
 * - **What settings does the device see.** The client runs the real renderer,
 *   and the renderer decides some things for itself from settings. Permission
 *   mode is the one that matters: with `chat.permissionMode: 'auto'` the
 *   renderer answers permission requests itself
 *   (`stores/chat/permissions.ts:277-283`) rather than drawing a card. A phone
 *   inheriting the desktop's Auto would therefore approve every gated tool call
 *   silently — leaving `claudeStream:setPermissionMode` off the allowlist does
 *   nothing to stop that, because nothing needs to be set. So the gateway hands
 *   devices an overlaid snapshot in which Auto is off and cannot be chosen.
 *
 * - **What arguments may reach a handler.** See `argGuards.ts`.
 *
 * Lives in `src/main/` rather than `src/shared/` on purpose: the client has no
 * use for either, and a device that could see the policy could not change it.
 */
import type { SettingsSchema } from '@shared/settings'

/**
 * Settings forced for every remote device, whatever the desktop has.
 *
 * All three close a path by which the renderer answers a permission request
 * without a human:
 * - `chat.permissionMode` — the mode itself.
 * - `chat.allowAutoPermission` — what `boundPermissionMode` resolves Auto
 *   against (`stores/chat/permissions.ts:56-63`), so a conversation that
 *   already holds an Auto override is pulled back to `default` too.
 * - `agents.mcp.alwaysAllow` — the *other* silent-allow branch in that same
 *   block: a tool on this list is allowed with no card and no Auto mode.
 */
export const REMOTE_SETTINGS_OVERLAY = {
  'chat.permissionMode': 'default',
  'chat.allowAutoPermission': false,
  'agents.mcp.alwaysAllow': []
} as const satisfies Partial<SettingsSchema>

/**
 * A settings snapshot as a remote device should see it.
 *
 * Secrets are already blanked upstream by `redactSecrets` in the
 * `settings:getAll` handler, so this adds only the overlay above.
 */
export function applyRemoteSettingsPolicy(settings: SettingsSchema): SettingsSchema {
  return { ...settings, ...REMOTE_SETTINGS_OVERLAY }
}

/**
 * Rewrite a response, or a forwarded event's arguments, before it reaches a
 * device. Keyed by channel so there is one table to read rather than a
 * condition buried in the gateway.
 *
 * `settings:changed` carries the same snapshot as `settings:getAll`, as its
 * first argument, and has to get the same treatment or the overlay would last
 * only until the user next edited any setting.
 */
export function applyRemoteResultPolicy(channel: string, result: unknown): unknown {
  if (channel !== 'settings:getAll') return result
  return applyRemoteSettingsPolicy(result as SettingsSchema)
}

export function applyRemoteEventPolicy(channel: string, args: unknown[]): unknown[] {
  if (channel !== 'settings:changed' || args.length === 0) return args
  return [applyRemoteSettingsPolicy(args[0] as SettingsSchema), ...args.slice(1)]
}

/**
 * The residue, recorded because it is not zero: `resolvePermissionMode`
 * (`src/shared/agents/chatBounds.ts:127-129`) keeps Auto when the brand's
 * `permissionModes` has no `'default'` entry, so the overlay alone would not
 * bind such a brand. `storedPermissionMode` already defaults HTTP-agentic
 * brands to `'default'` so none reaches that branch today, and the argument
 * guard on `respondToPermission` stops a decision rewriting a tool call
 * whatever the mode. If a brand without a `default` mode is ever added, this
 * needs revisiting — hence the test naming the assumption.
 */
export const REMOTE_AUTO_RESIDUE =
  'A brand whose permissionModes excludes "default" would keep Auto despite the overlay.'
