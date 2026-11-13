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

describe('useMessageSegments — agent image parts (WS18-3)', () => {
  it('promotes an agent screenshot to its own top-level image segment', () => {
    const { segments } = useMessageSegments(
      ref(
        message([
          { type: 'text', text: 'Here is the preview:' },
          {
            type: 'image',
            dataUri: 'data:image/png;base64,AAAA',
            mediaType: 'image/png',
            caption: 'http://localhost:5173/ · viewport'
          }
        ])
      )
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['text', 'image'])
    expect(segments.value[1]).toMatchObject({
      kind: 'image',
      part: { dataUri: 'data:image/png;base64,AAAA', caption: 'http://localhost:5173/ · viewport' }
    })
  })

  it('flushes an in-progress tool round so the screenshot is not swallowed into it', () => {
    const { segments } = useMessageSegments(
      ref(
        message([
          { type: 'thinking', text: 'capturing' },
          { type: 'tool-use', toolName: 'kleron_preview_screenshot', summary: 'Screenshot' },
          { type: 'image', dataUri: 'data:image/png;base64,BBBB', mediaType: 'image/png' },
          { type: 'text', text: 'Looks right.' }
        ])
      )
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['round', 'image', 'text'])
  })
})
