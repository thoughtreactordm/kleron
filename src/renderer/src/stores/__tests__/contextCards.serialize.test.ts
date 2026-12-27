import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useContextCardsStore } from '../contextCards'
import type { ContextCard } from '@shared/contextCards'
import type { KanbanCard } from '@shared/kanban'
import { buildKanbanContextCard } from '../../utils/kanbanContextCard'

// ---------------------------------------------------------------------------
// contextCards.serialize — image delivery modes (WS10-3).
//
// serialize() flattens pinned cards into the agent-facing text prefix. Image
// cards are special: they either travel as inline blocks (native → omitted from
// text), reference an on-disk path (file), or fall back to a placeholder note.
// ---------------------------------------------------------------------------

function imageCard(id: string, title = 'shot.png'): ContextCard {
  return {
    id,
    type: 'image',
    title,
    summary: 'image',
    content: 'data:image/png;base64,AAAA',
    source: { panelId: 'clipboard-paste', metadata: {} },
    pinned: true,
    createdAt: 0
  }
}

function textCard(id: string): ContextCard {
  return {
    id,
    type: 'pasted-text',
    title: 'note',
    summary: '1 line',
    content: 'hello world',
    preview: 'hello world',
    source: { panelId: 'clipboard-paste', metadata: {} },
    pinned: true,
    createdAt: 0
  }
}

describe('contextCards.serialize — image modes', () => {
  let store: ReturnType<typeof useContextCardsStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useContextCardsStore()
  })

  it('native mode omits image cards from the text (they ride as blocks)', () => {
    store.add(imageCard('img-1'))
    store.add(textCard('txt-1'))
    const out = store.serialize({ imageMode: 'native' })
    expect(out).not.toContain('shot.png')
    expect(out).toContain('note')
    expect(out).toContain('Intent: reference this')
    // header counts only the emitted (non-image) block
    expect(out).toContain('[Context: 1 item pinned]')
  })

  it('returns empty string when the only pinned card is a native image', () => {
    store.add(imageCard('img-1'))
    expect(store.serialize({ imageMode: 'native' })).toBe('')
  })

  it('file mode references the resolved on-disk path', () => {
    store.add(imageCard('img-1'))
    const out = store.serialize({ imageMode: 'file', imagePaths: { 'img-1': '/tmp/a/x.png' } })
    expect(out).toContain('Intent: analyze this')
    expect(out).toContain('[Image: /tmp/a/x.png — read this file to view the image]')
  })

  it('file mode notes undelivered when no path resolved', () => {
    store.add(imageCard('img-1'))
    const out = store.serialize({ imageMode: 'file', imagePaths: {} })
    expect(out).toContain('Intent: analyze this')
    expect(out).toContain('[Image attached — could not be delivered]')
  })

  it('placeholder / default mode notes the model cannot take images', () => {
    store.add(imageCard('img-1'))
    expect(store.serialize()).toContain('[Image attached — model does not support images]')
    expect(store.serialize()).toContain('Intent: analyze this')
    expect(store.serialize({ imageMode: 'placeholder' })).toContain(
      '[Image attached — model does not support images]'
    )
  })
})

describe('contextCards — pinned kanban cards', () => {
  let store: ReturnType<typeof useContextCardsStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useContextCardsStore()
  })

  // A body long enough that the chip excerpt (400 chars) cuts it mid-sentence.
  const longBody = `## Goal\n\n${'Rename the panel and keep layouts working. '.repeat(20)}\n\n### Scope\n\n- the final bullet`

  it('sends the full card body, not the truncated chip excerpt', () => {
    store.add(buildKanbanContextCard(kanbanCard(longBody), 'In Progress'))
    const out = store.serialize()
    expect(out).toContain('### Scope\n\n- the final bullet')
    expect(out).not.toContain('…')
    expect(out).toContain('Status: In Progress')
    expect(out).toContain('Id: WS27-1')
    expect(out).toContain('kleron_run_checks')
    expect(out).toContain('kleron_task_in_review')
  })

  it('intentRequest includes default intents, for a send with nothing typed', () => {
    store.add(buildKanbanContextCard(kanbanCard(longBody), 'In Progress'))
    expect(store.customHintPrefix()).toBe('')
    expect(store.intentRequest()).toBe('work this card')
  })
})

function kanbanCard(body: string): KanbanCard {
  return {
    taskId: '01TESTCARD0000000000000000',
    title: 'Prose shell',
    status: 'in-progress',
    priority: 'high',
    labels: ['renderer'],
    workstream: 'WS27',
    workstreamId: 'WS27-1',
    created: '2026-10-01T00:00:00.000Z',
    updated: '2026-10-01T00:00:00.000Z',
    order: 0,
    body,
    extra: {}
  }
}
