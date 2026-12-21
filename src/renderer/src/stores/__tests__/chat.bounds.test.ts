import { beforeEach, describe, expect, it } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { useAgentConfig } from '../../composables/useAgentConfig'
import type { AgentConfig } from '../../types'

// ---------------------------------------------------------------------------
// Lite chat bounds (WS24-9): FAFO, the effort ceiling and the Auto permission
// mode resolve at the store, so every send path inherits them.
// ---------------------------------------------------------------------------

function catalogAgent(id: string): AgentConfig {
  const agent = useAgentConfig().getAgentById(id)
  if (!agent) throw new Error(`test catalog missing agent ${id}`)
  return agent
}

describe('chat bounds', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>
  let settings: ReturnType<typeof useSettingsStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    settings = useSettingsStore()
    chat.currentConversationId = 'c1'
  })

  it('FAFO reads as off and will not toggle when disallowed', async () => {
    chat.setFafoFor('c1', true)
    expect(chat.fafoFor('c1')).toBe(true)

    await settings.set('chat.allowFafo', false)
    expect(chat.fafoFor('c1')).toBe(false)
    expect(chat.fafoMode).toBe(false)
    expect(chat.toggleFafo()).toBe(false)
  })

  it('a stored Auto resolves to Default when disallowed (Claude)', async () => {
    chat.setComposerAgent('c1', catalogAgent('claude-sonnet'))
    chat.setPermissionModeFor('c1', 'auto')
    expect(chat.permissionModeFor('c1')).toBe('auto')

    await settings.set('chat.allowAutoPermission', false)
    expect(chat.permissionModeFor('c1')).toBe('default')
    // Pushed to the live session as the CLI's default mode, never acceptEdits.
    chat.syncPermissionMode('c1')
    expect(h.api.claudeStreamSetPermissionMode).toHaveBeenLastCalledWith('c1', 'default')
    // Selecting Auto again is refused, and the cycle skips it.
    chat.setPermissionModeFor('c1', 'auto')
    expect(chat.permissionModeFor('c1')).toBe('default')
    expect(chat.cyclePermissionMode()).toBe('plan')
    expect(chat.cyclePermissionMode()).toBe('default')
  })

  it('Codex falls back to its sandboxed Default when Auto is not allowed (App Server)', async () => {
    chat.setComposerAgent('c1', catalogAgent('codex-gpt-5.4'))
    chat.setPermissionModeFor('c1', 'auto')
    await settings.set('chat.allowAutoPermission', false)
    expect(chat.permissionModeFor('c1')).toBe('default')
  })

  it('clamps composer and card efforts to the ceiling', async () => {
    const claude = catalogAgent('claude-sonnet')
    chat.setComposerAgent('c1', claude)
    chat.setComposerEffort('c1', 'max')
    await settings.set('chat.effortCeiling', 'medium')

    expect(chat.effectiveEffortFor('c1')).toBe('medium')
    // A card kicked off at ultracode runs at the ceiling.
    expect(chat.boundedEffort(claude, 'ultracode')).toBe('medium')
    // The composer offers only levels within the ceiling, and no Default.
    expect(chat.effortOptionsFor(claude)).toEqual(['low', 'medium'])
  })

  it('a hidden picker sends the ceiling, not the stale selection', async () => {
    const claude = catalogAgent('claude-sonnet')
    chat.setComposerAgent('c1', claude)
    chat.setComposerEffort('c1', 'low')
    await settings.set('chat.effortCeiling', 'medium')
    await settings.set('chat.showEffortPicker', false)

    expect(chat.effectiveEffortFor('c1')).toBe('medium')
    // Card efforts are explicit, so they keep a lower level.
    expect(chat.boundedEffort(claude, 'low')).toBe('low')
    expect(chat.cycleEffort(1)).toBeNull()
  })
})
