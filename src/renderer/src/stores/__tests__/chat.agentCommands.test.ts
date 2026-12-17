import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { computed, ref } from 'vue'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useChatTypeaheads } from '@renderer/composables/useChatTypeaheads'
import type { AgentConfig } from '@renderer/types'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

describe('agent:commands ingestion', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  it('stores commands per conversation, replaces on update, clears on empty, never leaks', () => {
    const termA = streamTerminal('conv-A')
    const termB = streamTerminal('conv-B')
    chat.startAgentMessage(termA, 'Muse')
    chat.startAgentMessage(termB, 'Muse')

    h.emitParserEvent(
      streamEvent('agent:commands', termA, {
        message: '',
        commands: [
          { name: 'compact', description: 'Compact' },
          { name: 'import', description: 'Import', hint: 'session id or path' }
        ]
      })
    )
    expect(chat.agentCommandsFor('conv-A')).toEqual([
      { name: 'compact', description: 'Compact' },
      { name: 'import', description: 'Import', hint: 'session id or path' }
    ])
    expect(chat.agentCommandsFor('conv-B')).toEqual([])

    // Latest update wins wholesale (no duplication across respawns).
    h.emitParserEvent(
      streamEvent('agent:commands', termA, {
        message: '',
        commands: [{ name: 'plan', description: 'Plan' }]
      })
    )
    expect(chat.agentCommandsFor('conv-A').map((c) => c.name)).toEqual(['plan'])

    // An empty update clears only that conversation's menu.
    h.emitParserEvent(streamEvent('agent:commands', termA, { message: '', commands: [] }))
    expect(chat.agentCommandsFor('conv-A')).toEqual([])
    expect(chat.agentCommandsFor('conv-B')).toEqual([])
  })

  it('deduplicates colliding agent commands in slashMenu, skips argumentHint on select, and filters case-insensitively', () => {
    const input = ref('/')
    chat.slashCommands = [{ name: 'compact', description: 'Native compact', source: 'builtin' }]
    const nativeName = 'compact'
    const agentCommands = computed(() => [
      { name: nativeName, description: 'Agent duplicate', source: 'agent' as const },
      { name: nativeName.toUpperCase(), description: 'Case duplicate', source: 'agent' as const },
      {
        name: 'compact-context',
        description: 'Compact context',
        argumentHint: '<instructions>',
        source: 'agent' as const
      }
    ])

    const { slashMenu } = useChatTypeaheads({
      input,
      projectFiles: computed(() => []),
      familiars: computed(() => []),
      agentCommands
    })

    const matchesForNative = slashMenu.filtered.value.filter(
      (c) => c.name.toLowerCase() === nativeName.toLowerCase()
    )
    expect(matchesForNative).toHaveLength(1)
    expect(matchesForNative[0].source).not.toBe('agent')

    // Case-insensitive filtering with '/COMP' finds 'compact-context'
    input.value = '/COMP'
    expect(slashMenu.filtered.value.some((c) => c.name === 'compact-context')).toBe(true)

    // Selecting an agent command with argumentHint inserts only '/<name> '
    const agentCmdIdx = slashMenu.filtered.value.findIndex((c) => c.name === 'compact-context')
    slashMenu.select(agentCmdIdx)
    expect(input.value).toBe('/compact-context ')
  })

  it('clears agentCommands on brand switch and conversation deletion', async () => {
    const term = streamTerminal('conv-A')
    chat.ensureConvState('conv-A')
    chat.startAgentMessage(term, 'Muse')
    h.emitParserEvent(
      streamEvent('agent:commands', term, {
        message: '',
        commands: [{ name: 'plan', description: 'Plan' }]
      })
    )
    expect(chat.agentCommandsFor('conv-A')).toHaveLength(1)

    const museAgent = { id: 'muse-1', brand: 'muse', label: 'Muse' } as AgentConfig
    const claudeAgent = { id: 'claude-sonnet', brand: 'claude', label: 'Claude' } as AgentConfig
    chat.setComposerAgent('conv-A', museAgent)
    // Switching brand clears stale commands from the previous brand
    chat.setComposerAgent('conv-A', claudeAgent)
    expect(chat.agentCommandsFor('conv-A')).toEqual([])

    // Re-populate and verify conversation deletion also removes the entry
    h.emitParserEvent(
      streamEvent('agent:commands', term, {
        message: '',
        commands: [{ name: 'plan', description: 'Plan' }]
      })
    )
    expect(chat.agentCommandsFor('conv-A')).toHaveLength(1)
    await chat.deleteConversation('conv-A')
    expect(chat.agentCommandsFor('conv-A')).toEqual([])
  })
})
