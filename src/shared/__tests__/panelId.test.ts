import { describe, it, expect } from 'vitest'
import {
  parsePanelId,
  panelKind,
  chatPanelId,
  isChatPanelId,
  kanbanCardPanelId,
  isKanbanCardPanelId,
  renameLegacyPanels
} from '../panelId'
import { PANEL_METADATA } from '../panels'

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

  it('parses kanbanCard:<taskId> and carries the taskId', () => {
    expect(parsePanelId('kanbanCard:01M94-2')).toEqual({
      kind: 'kanbanCard',
      instanceId: 'kanbanCard:01M94-2',
      taskId: '01M94-2'
    })
  })
})

describe('timer panel ids', () => {
  it('keep the whole timer id, also when it ends in -<digits>', () => {
    expect(parsePanelId('timer-3f2b-77')).toEqual({
      kind: 'dynamicTimer',
      instanceId: 'timer-3f2b-77',
      timerId: '3f2b-77'
    })
    expect(PANEL_METADATA.dynamicTimer.internal).toBe(true)
  })
})

describe('kanbanCardPanelId / isKanbanCardPanelId', () => {
  it('round-trips kanbanCard panel ids and resolves metadata as internal multi-instance', () => {
    const id = kanbanCardPanelId('task-123')
    expect(id).toBe('kanbanCard:task-123')
    expect(isKanbanCardPanelId(id)).toBe(true)
    expect(isKanbanCardPanelId('kanban')).toBe(false)
    expect(panelKind(id)).toBe('kanbanCard')
    expect(PANEL_METADATA.kanbanCard).toBeDefined()
    expect(PANEL_METADATA.kanbanCard.internal).toBe(true)
    expect(PANEL_METADATA.kanbanCard.multiInstance).toBe(true)
    expect(PANEL_METADATA.kanbanCard.featureKey).toBe('kanban.enabled')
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

describe('renameLegacyPanels', () => {
  it('rewrites a markdown panel everywhere the layout references it', () => {
    const layout = {
      grid: {
        root: { data: { id: '7', views: ['explorer', 'markdown'], activeView: 'markdown' } }
      },
      panels: {
        explorer: { id: 'explorer', contentComponent: 'explorerPanel' },
        markdown: { id: 'markdown', contentComponent: 'markdownPanel', title: 'Markdown' }
      },
      popoutGroups: [{ data: { id: '9', views: ['markdown'] } }]
    }
    expect(renameLegacyPanels(layout)).toEqual({
      grid: { root: { data: { id: '7', views: ['explorer', 'prose'], activeView: 'prose' } } },
      panels: {
        explorer: { id: 'explorer', contentComponent: 'explorerPanel' },
        prose: { id: 'prose', contentComponent: 'prosePanel', title: 'Prose' }
      },
      popoutGroups: [{ data: { id: '9', views: ['prose'] } }]
    })
  })

  it('leaves panel params untouched', () => {
    const layout = {
      panels: { 'editor-2': { id: 'editor-2', params: { language: 'markdown' } } }
    }
    expect(renameLegacyPanels(layout)).toBe(layout)
  })
})
