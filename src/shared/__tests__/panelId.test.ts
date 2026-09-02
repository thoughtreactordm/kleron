import { describe, it, expect } from 'vitest'
import { parsePanelId, panelKind, chatPanelId, isChatPanelId } from '../panelId'

describe('parsePanelId', () => {
  it('parses a bare singleton id as its own kind', () => {
    expect(parsePanelId('editor')).toEqual({ kind: 'editor', instanceId: 'editor' })
  })

  it('strips a numeric instance suffix to recover the kind', () => {
    expect(parsePanelId('editor-2')).toEqual({ kind: 'editor', instanceId: 'editor-2' })
    expect(parsePanelId('terminal-13')).toEqual({ kind: 'terminal', instanceId: 'terminal-13' })
  })

  it('reads a canonical chat id, carrying the conversation id', () => {
    expect(parsePanelId('chat:abc')).toEqual({
      kind: 'chat',
      instanceId: 'chat:abc',
      conversationId: 'abc'
    })
  })

  it('does not truncate a conversation id that itself ends in -<digits>', () => {
    // `replace(/-\d+$/, '')` would corrupt this — the parser must not.
    expect(parsePanelId('chat:conv-2')).toEqual({
      kind: 'chat',
      instanceId: 'chat:conv-2',
      conversationId: 'conv-2'
    })
  })

  it('treats a bare legacy chat id as chat kind with no conversation id', () => {
    expect(parsePanelId('chat')).toEqual({ kind: 'chat', instanceId: 'chat' })
  })
})

describe('panelKind', () => {
  it('returns the kind for every id shape', () => {
    expect(panelKind('editor')).toBe('editor')
    expect(panelKind('editor-2')).toBe('editor')
    expect(panelKind('chat')).toBe('chat')
    expect(panelKind('chat:conv-2')).toBe('chat')
  })
})

describe('chatPanelId / isChatPanelId', () => {
  it('builds and recognizes canonical chat ids', () => {
    const id = chatPanelId('xyz')
    expect(id).toBe('chat:xyz')
    expect(isChatPanelId(id)).toBe(true)
  })

  it('recognizes the legacy bare chat id but not other panels', () => {
    expect(isChatPanelId('chat')).toBe(true)
    expect(isChatPanelId('editor-2')).toBe(false)
  })
})
