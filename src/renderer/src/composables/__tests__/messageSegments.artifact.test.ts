import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { useMessageSegments } from '../useMessageSegments'
import type { ChatMessage } from '../../types'

function message(parts: ChatMessage['parts']): ChatMessage {
  return {
    id: 'm1',
    role: 'agent',
    content: '',
    timestamp: '2026-07-26T00:00:00.000Z',
    parts
  }
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('useMessageSegments — artifact parts (WS14-7)', () => {
  it('promotes an artifact part to its own top-level segment', () => {
    const { segments } = useMessageSegments(
      ref(
        message([
          { type: 'text', text: 'Made you a chart.' },
          {
            type: 'artifact',
            artifactId: '01abc-sales-chart',
            artifactType: 'svg',
            title: 'Sales chart',
            version: 1
          }
        ])
      )
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['text', 'artifact'])
    expect(segments.value[1]).toMatchObject({
      kind: 'artifact',
      part: { artifactId: '01abc-sales-chart', version: 1 }
    })
  })

  it('flushes an in-progress tool round so the card is not swallowed into it', () => {
    const { segments } = useMessageSegments(
      ref(
        message([
          { type: 'thinking', text: 'drafting' },
          { type: 'tool-use', toolName: 'Write', summary: 'Write chart.svg' },
          {
            type: 'artifact',
            artifactId: '01abc-sales-chart',
            artifactType: 'svg',
            title: 'Sales chart',
            version: 2
          },
          { type: 'text', text: 'Done.' }
        ])
      )
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['round', 'artifact', 'text'])
  })
})
