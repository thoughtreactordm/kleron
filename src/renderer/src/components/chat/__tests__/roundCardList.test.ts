import { describe, expect, it, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  capRoundGroups,
  groupRoundParts,
  type RoundInnerPart
} from '@renderer/composables/useMessageSegments'

describe('RoundCardList capping logic', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  function makeToolParts(count: number, activeLast = false): RoundInnerPart[] {
    const parts: RoundInnerPart[] = []
    for (let i = 1; i <= count; i++) {
      parts.push({
        type: 'tool-use',
        toolName: 'Read',
        summary: `Read file_${i}.ts`,
        callId: `call-${i}`,
        count: 1
      })
      if (!activeLast || i < count) {
        parts.push({
          type: 'tool-result',
          callId: `call-${i}`,
          content: `result for ${i}`
        })
      }
    }
    return parts
  }

  it('groups tool calls correctly', () => {
    const parts = makeToolParts(6)
    const groups = groupRoundParts(parts)
    expect(groups).toHaveLength(6)
    expect(groups.every((g) => g.kind === 'tool-card')).toBe(true)
  })

  it('honors default maxVisibleCalls setting of 4', () => {
    const settingsStore = useSettingsStore()
    expect(settingsStore.get('chat.tools.maxVisibleCalls')).toBe(4)
    expect(settingsStore.get('chat.tools.autoExpandMode')).toBe('active-only')
  })

  it('computes active tool call while streaming', () => {
    const parts = makeToolParts(6, true)
    const groups = groupRoundParts(parts)
    expect(groups).toHaveLength(6)

    const last = groups[5]
    expect(last.kind).toBe('tool-card')
    if (last.kind === 'tool-card') {
      expect(last.result).toBeUndefined()
    }

    const first = groups[0]
    expect(first.kind).toBe('tool-card')
    if (first.kind === 'tool-card') {
      expect(first.result).toBeDefined()
    }
  })

  function callIds(groups: ReturnType<typeof groupRoundParts>): string[] {
    return groups.map((g) => (g.kind === 'tool-card' ? (g.toolUse.callId ?? '') : g.kind))
  }

  it('keeps the most recent calls when capped', () => {
    const { visible, hiddenCount } = capRoundGroups(groupRoundParts(makeToolParts(6, true)), 4)
    expect(callIds(visible)).toEqual(['call-3', 'call-4', 'call-5', 'call-6'])
    expect(hiddenCount).toBe(2)
  })

  it('never folds Kleron tool calls, namespaced or bare', () => {
    const parts = makeToolParts(6)
    parts.splice(
      0,
      0,
      {
        type: 'tool-use',
        toolName: 'mcp__kleron__kleron_kanban_move_card',
        summary: 'move',
        callId: 'k-1'
      },
      { type: 'tool-result', callId: 'k-1', content: '{}' }
    )
    parts.splice(
      6,
      0,
      { type: 'tool-use', toolName: 'kleron_wiki_read', summary: 'read', callId: 'k-2' },
      { type: 'tool-result', callId: 'k-2', content: '{}' }
    )
    const { visible, hiddenCount } = capRoundGroups(groupRoundParts(parts), 2)
    expect(callIds(visible)).toEqual(['k-1', 'k-2', 'call-5', 'call-6'])
    expect(hiddenCount).toBe(4)
  })

  it('counts only tool calls against the cap, and folds a thought with the call after it', () => {
    const parts = makeToolParts(6).flatMap((part): RoundInnerPart[] =>
      part.type === 'tool-use'
        ? [{ type: 'thinking', text: `before ${part.callId}` }, part]
        : [part]
    )
    parts.push({ type: 'thinking', text: 'last' })
    const { visible, hiddenCount } = capRoundGroups(groupRoundParts(parts), 2)
    expect(visible.map((g) => (g.kind === 'thinking' ? g.parts[0].text : callIds([g])[0]))).toEqual(
      ['before call-5', 'call-5', 'before call-6', 'call-6', 'last']
    )
    expect(hiddenCount).toBe(4)
  })

  it('shows everything under the cap', () => {
    const groups = groupRoundParts(makeToolParts(3))
    expect(capRoundGroups(groups, 4)).toEqual({ visible: groups, hiddenCount: 0 })
  })
})
