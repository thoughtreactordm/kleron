// @vitest-environment node
//
// The remote settings overlay (PR #49 review, B1).
//
// Leaving `claudeStream:setPermissionMode` off the allowlist does not stop a
// phone approving tool calls silently, because nothing has to be set: the
// client runs the real renderer, and the renderer answers permission requests
// itself when the mode it inherited is Auto. These tests pin the overlay that
// closes that, and the two other silent-allow paths in the same code.
import { describe, expect, it } from 'vitest'
import { SETTINGS_DEFAULTS } from '@shared/settings'
import { resolvePermissionMode } from '@shared/agents/chatBounds'
import {
  REMOTE_SETTINGS_OVERLAY,
  applyRemoteEventPolicy,
  applyRemoteResultPolicy,
  applyRemoteSettingsPolicy
} from '../policy'

/** A desktop set up the way that makes a phone dangerous. */
const AUTO_DESKTOP = {
  ...SETTINGS_DEFAULTS,
  'chat.permissionMode': 'auto' as const,
  'chat.allowAutoPermission': true,
  'agents.mcp.alwaysAllow': ['Bash', 'Write']
}

describe('the overlay closes every silent-allow path', () => {
  it('turns Auto off and takes away the setting that permits it', () => {
    const seen = applyRemoteSettingsPolicy(AUTO_DESKTOP)
    expect(seen['chat.permissionMode']).toBe('default')
    expect(seen['chat.allowAutoPermission']).toBe(false)
  })

  it('empties the always-allow list', () => {
    // The other branch of the same condition in stores/chat/permissions.ts:277:
    // a tool on this list is allowed with no card, whatever the mode.
    expect(applyRemoteSettingsPolicy(AUTO_DESKTOP)['agents.mcp.alwaysAllow']).toEqual([])
  })

  it('binds a conversation that already holds an Auto override', () => {
    // The renderer resolves a per-conversation override through
    // resolvePermissionMode against `chat.allowAutoPermission`, so turning that
    // off is what reaches an override the overlay cannot see.
    const seen = applyRemoteSettingsPolicy(AUTO_DESKTOP)
    expect(resolvePermissionMode('auto', seen['chat.allowAutoPermission'], undefined)).toBe(
      'default'
    )
  })

  it('leaves every other setting as the desktop has it', () => {
    const seen = applyRemoteSettingsPolicy(AUTO_DESKTOP)
    const overlaid = new Set(Object.keys(REMOTE_SETTINGS_OVERLAY))
    for (const key of Object.keys(AUTO_DESKTOP)) {
      if (overlaid.has(key)) continue
      expect(seen[key as keyof typeof seen]).toEqual(AUTO_DESKTOP[key as keyof typeof AUTO_DESKTOP])
    }
  })

  it('does not mutate the desktop snapshot it was given', () => {
    applyRemoteSettingsPolicy(AUTO_DESKTOP)
    expect(AUTO_DESKTOP['chat.permissionMode']).toBe('auto')
    expect(AUTO_DESKTOP['agents.mcp.alwaysAllow']).toEqual(['Bash', 'Write'])
  })
})

describe('it applies on both paths a device learns settings from', () => {
  it('overlays the settings:getAll result', () => {
    const result = applyRemoteResultPolicy('settings:getAll', AUTO_DESKTOP) as Record<
      string,
      unknown
    >
    expect(result['chat.permissionMode']).toBe('default')
  })

  it('overlays the settings:changed event, so an edit cannot undo it', () => {
    // Without this the overlay would hold only until the user next changed any
    // setting on the desktop, at which point the phone would be handed Auto.
    const [snapshot, overrideKeys] = applyRemoteEventPolicy('settings:changed', [
      AUTO_DESKTOP,
      ['chat.permissionMode']
    ]) as [Record<string, unknown>, string[]]
    expect(snapshot['chat.permissionMode']).toBe('default')
    expect(snapshot['chat.allowAutoPermission']).toBe(false)
    // The rest of the event's arguments ride along untouched.
    expect(overrideKeys).toEqual(['chat.permissionMode'])
  })

  it('leaves other channels alone', () => {
    const rows = [{ id: 'c1' }]
    expect(applyRemoteResultPolicy('chat:listConversations', rows)).toBe(rows)
    expect(applyRemoteEventPolicy('parser:event', [rows])).toEqual([rows])
  })

  it('tolerates a settings:changed with no arguments', () => {
    expect(applyRemoteEventPolicy('settings:changed', [])).toEqual([])
  })
})

describe('the residue is still what the comment says it is', () => {
  it('keeps Auto for a brand whose modes exclude default', () => {
    // Named rather than fixed: no brand reaches this today, because
    // storedPermissionMode defaults HTTP-agentic brands to 'default'. If a
    // brand without a 'default' mode is ever added, this flips and the overlay
    // stops being sufficient on its own — the argument guard on
    // respondToPermission is what still holds.
    expect(resolvePermissionMode('auto', false, ['auto'])).toBe('auto')
    // And with 'default' available, the overlay binds it.
    expect(resolvePermissionMode('auto', false, ['auto', 'default'])).toBe('default')
  })
})
