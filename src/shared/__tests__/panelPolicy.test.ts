import { describe, it, expect } from 'vitest'
import { panelCapabilities } from '../panels'

describe('panelCapabilities', () => {
  it('locks every capability for the chat zone in Chat Mode', () => {
    expect(panelCapabilities('chat-zone', 'chat')).toEqual({
      closable: false,
      movable: false,
      pinnable: false,
      poppable: false,
      acceptsTabs: false
    })
  })

  it('opens every capability for a standard panel in Chat Mode', () => {
    expect(panelCapabilities('standard', 'chat')).toEqual({
      closable: true,
      movable: true,
      pinnable: true,
      poppable: true,
      acceptsTabs: true
    })
  })

  it('opens every capability in Editor Mode — there is no protected zone', () => {
    // The chat-zone role should never survive into Editor Mode, but guard on mode
    // too so a stale role cannot re-privilege a panel.
    expect(panelCapabilities('chat-zone', 'editor').closable).toBe(true)
    expect(panelCapabilities('standard', 'editor').closable).toBe(true)
  })

  it('returns a fresh object each call so callers cannot mutate the policy', () => {
    const a = panelCapabilities('chat-zone', 'chat')
    a.closable = true
    expect(panelCapabilities('chat-zone', 'chat').closable).toBe(false)
  })
})
