import { describe, it, expect } from 'vitest'
import type { HandoffDividerPart } from '@shared/chat'
import type { ChatMessage } from '@renderer/types'
import {
  detectPendingHandoff,
  formatApproxTokens,
  handoffDividerLabel,
  handoffModeLabel,
  isAgentSwitchFrom
} from '../handoff'

function makeAgentMsg(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'm2',
    role: 'agent',
    content: 'Hello',
    timestamp: '2026-01-01T00:00:00Z',
    agentLabel: 'Claude Opus',
    brand: 'claude',
    model: 'claude-opus-4-6',
    ...overrides
  }
}

describe('formatApproxTokens', () => {
  it('formats small, thousands, and millions compactly', () => {
    expect(formatApproxTokens(0)).toBe('0')
    expect(formatApproxTokens(450)).toBe('450')
    expect(formatApproxTokens(1000)).toBe('1k')
    expect(formatApproxTokens(6400)).toBe('6.4k')
    expect(formatApproxTokens(1800)).toBe('1.8k')
    expect(formatApproxTokens(1_250_000)).toBe('1.3M')
  })
})

describe('handoffDividerLabel', () => {
  it('formats verbatim handoffs', () => {
    const part: HandoffDividerPart = {
      type: 'handoff-divider',
      fromAgentLabel: 'Claude Opus',
      toAgentLabel: 'Codex',
      mode: 'verbatim',
      turnsIncluded: 12,
      estimatedTokens: 6400
    }
    expect(handoffDividerLabel(part)).toBe(
      'Handed off from Claude Opus → Codex · 12 turns (~6.4k tokens)'
    )
  })

  it('formats delta return handoffs', () => {
    const part: HandoffDividerPart = {
      type: 'handoff-divider',
      fromAgentLabel: 'Codex',
      toAgentLabel: 'Claude Opus',
      mode: 'delta',
      turnsIncluded: 3,
      estimatedTokens: 1800
    }
    expect(handoffDividerLabel(part)).toBe(
      'Resumed Claude Opus · caught up on 3 turns from Codex (~1.8k tokens)'
    )
  })

  it('formats summary handoffs with singular turn', () => {
    const part: HandoffDividerPart = {
      type: 'handoff-divider',
      fromAgentLabel: 'Claude Opus',
      toAgentLabel: 'Codex',
      mode: 'summary',
      turnsIncluded: 1,
      estimatedTokens: 900
    }
    expect(handoffDividerLabel(part)).toBe(
      'Handed off from Claude Opus → Codex · summarized 1 turn (~900 tokens)'
    )
  })

  it('formats native model switches without token counts', () => {
    const part: HandoffDividerPart = {
      type: 'handoff-divider',
      fromAgentLabel: 'Claude Opus',
      toAgentLabel: 'Claude Sonnet',
      mode: 'native-model-switch',
      turnsIncluded: 0,
      estimatedTokens: 0
    }
    expect(handoffDividerLabel(part)).toBe(
      'Switched Claude Opus → Claude Sonnet · native session kept'
    )
  })

  it('maps every delivery mode to a badge label', () => {
    expect(handoffModeLabel('verbatim')).toBe('Verbatim')
    expect(handoffModeLabel('delta')).toBe('Delta')
    expect(handoffModeLabel('summary')).toBe('Summary')
    expect(handoffModeLabel('native-model-switch')).toBe('Native session')
  })
})

describe('detectPendingHandoff', () => {
  it('returns null when disabled or when no agent has spoken yet', () => {
    expect(
      detectPendingHandoff({
        messages: [makeAgentMsg()],
        selectedAgent: { label: 'Codex', brand: 'openai', model: 'gpt-5.4' },
        handoffEnabled: false,
        handoffMode: 'auto'
      })
    ).toBeNull()

    expect(
      detectPendingHandoff({
        messages: [{ id: 'm1', role: 'user', content: 'Hi', timestamp: '2026-01-01T00:00:00Z' }],
        selectedAgent: { label: 'Codex', brand: 'openai', model: 'gpt-5.4' },
        handoffEnabled: true,
        handoffMode: 'auto'
      })
    ).toBeNull()
  })

  it('returns null when selected agent matches the last speaking agent', () => {
    expect(
      detectPendingHandoff({
        messages: [makeAgentMsg()],
        selectedAgent: { label: 'Claude Opus', brand: 'claude', model: 'claude-opus-4-6' },
        handoffEnabled: true,
        handoffMode: 'auto'
      })
    ).toBeNull()
  })

  it('detects a cross-brand handoff', () => {
    const info = detectPendingHandoff({
      messages: [makeAgentMsg()],
      selectedAgent: { label: 'Codex', brand: 'openai', model: 'gpt-5.4' },
      handoffEnabled: true,
      handoffMode: 'auto'
    })
    expect(info).not.toBeNull()
    expect(info?.kind).toBe('auto')
    expect(info?.chipLabel).toBe('Handoff from Claude Opus ready')
  })

  it('detects a delta return when target brand has a synced session', () => {
    const info = detectPendingHandoff({
      messages: [makeAgentMsg({ agentLabel: 'Codex', brand: 'openai', model: 'gpt-5.4' })],
      selectedAgent: { label: 'Claude Opus', brand: 'claude', model: 'claude-opus-4-6' },
      sessionIds: { claude: 'sess-1', claudeSyncedMsgId: 'm1' },
      handoffEnabled: true,
      handoffMode: 'auto'
    })
    expect(info?.kind).toBe('delta')
    expect(info?.sinceMessageId).toBe('m1')
    expect(info?.chipLabel).toBe('Handoff from Codex ready')
  })

  it('detects a same-brand native model switch when supported', () => {
    const info = detectPendingHandoff({
      messages: [makeAgentMsg()],
      selectedAgent: { label: 'Claude Sonnet', brand: 'claude', model: 'claude-sonnet-4-6' },
      sessionIds: { claude: 'sess-1' },
      handoffEnabled: true,
      handoffMode: 'auto',
      supportsResumeAcrossModels: true
    })
    expect(info?.kind).toBe('native-model-switch')
    expect(info?.tooltip).toContain('native session will be kept')
  })
})

describe('isAgentSwitchFrom', () => {
  const haiku = { label: 'Haiku', brand: 'claude' as const, model: 'haiku' }

  it.each(['claude-haiku-5-5', 'claude-haiku-4-5-20251001', 'haiku'])(
    'treats the haiku alias and a reply reported as %s as one model',
    (model) => {
      const reply = makeAgentMsg({ agentLabel: 'Haiku 5.5', model })
      expect(isAgentSwitchFrom(reply, haiku)).toBe(false)
      expect(
        detectPendingHandoff({
          messages: [reply],
          selectedAgent: haiku,
          handoffEnabled: true,
          handoffMode: 'auto'
        })
      ).toBeNull()
    }
  )

  it('ignores the release date a reply adds to a pinned model', () => {
    const reply = makeAgentMsg({ model: 'claude-opus-4-6-20260101' })
    const opus = { label: 'Opus 4.6', brand: 'claude' as const, model: 'claude-opus-4-6' }
    expect(isAgentSwitchFrom(reply, opus)).toBe(false)
  })

  it.each([
    ['claude-sonnet-5-5', 'haiku'],
    ['claude-haiku-5-5', 'claude-opus-5-5'],
    ['claude-opus-4-6', 'claude-opus-5-5'],
    ['claude-opus-5', 'claude-opus-5-5'],
    ['claude-opus-4-6', 'claude-opus-4-6[1m]']
  ])('still sees a switch from %s to %s', (from, to) => {
    const target = { label: 'Next', brand: 'claude' as const, model: to }
    expect(isAgentSwitchFrom(makeAgentMsg({ model: from }), target)).toBe(true)
  })
})
