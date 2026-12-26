// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { HandoffDividerPart } from '@shared/chat'
import { mountInApp, stubWindowApi } from '@renderer/__tests__/mount'
import HandoffDividerRow from '../HandoffDividerRow.vue'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- inferred helper
function mountDivider(part: HandoffDividerPart) {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mountInApp(HandoffDividerRow, { pinia, props: { part } })
}

describe('HandoffDividerRow', () => {
  beforeEach(() => {
    stubWindowApi()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('renders verbatim handoff and expands payload preview on click', async () => {
    const { wrapper } = mountDivider({
      type: 'handoff-divider',
      fromAgentLabel: 'Claude Opus',
      toAgentLabel: 'Codex',
      mode: 'verbatim',
      turnsIncluded: 12,
      estimatedTokens: 6400,
      payloadPreview: '<kleron-handoff>Prior turns content</kleron-handoff>'
    })

    const trigger = wrapper.find('button')
    expect(trigger.exists()).toBe(true)
    expect(trigger.text()).toContain(
      'Handed off from Claude Opus → Codex · 12 turns (~6.4k tokens)'
    )
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(wrapper.text()).not.toContain('Prior turns content')

    await trigger.trigger('click')
    await nextTick()

    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(wrapper.text()).toContain('Prior turns content')
    expect(wrapper.text()).toContain('Verbatim')
    wrapper.unmount()
  })

  it('renders delta return label', () => {
    const { wrapper } = mountDivider({
      type: 'handoff-divider',
      fromAgentLabel: 'Codex',
      toAgentLabel: 'Claude Opus',
      mode: 'delta',
      turnsIncluded: 3,
      estimatedTokens: 1800,
      payloadPreview: 'Delta context'
    })

    expect(wrapper.text()).toContain(
      'Resumed Claude Opus · caught up on 3 turns from Codex (~1.8k tokens)'
    )
    wrapper.unmount()
  })

  it('renders summary handoff with degraded badge when summarization fell back', () => {
    const { wrapper } = mountDivider({
      type: 'handoff-divider',
      fromAgentLabel: 'Claude Opus',
      toAgentLabel: 'Codex',
      mode: 'summary',
      turnsIncluded: 28,
      estimatedTokens: 3200,
      usedCheckpoint: true,
      degraded: true,
      payloadPreview: 'Truncated fallback'
    })

    expect(wrapper.text()).toContain(
      'Handed off from Claude Opus → Codex · summarized 28 turns (~3.2k tokens)'
    )
    expect(wrapper.text()).toContain('degraded')
    wrapper.unmount()
  })

  it('renders native model switch without a collapsible trigger when no preview exists', () => {
    const { wrapper } = mountDivider({
      type: 'handoff-divider',
      fromAgentLabel: 'Claude Opus',
      toAgentLabel: 'Claude Sonnet',
      mode: 'native-model-switch',
      turnsIncluded: 0,
      estimatedTokens: 0
    })

    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.text()).toContain('Switched Claude Opus → Claude Sonnet · native session kept')
    wrapper.unmount()
  })
})
