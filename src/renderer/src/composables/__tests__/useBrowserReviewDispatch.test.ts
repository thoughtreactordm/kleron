import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useBrowserReviewTrayStore } from '@renderer/stores/browserReviewTray'

const addToastMock = vi.fn()
const setDraftForMock = vi.fn()
const draftForMock = vi.fn(() => '')
const openConversationPanelMock = vi.fn(async () => {})
const ensurePanelMock = vi.fn()
const addContextCardMock = vi.fn()
const createCardMock = vi.fn(async (input: { title: string; body: string }) => ({
  taskId: 'card-1',
  workstreamId: 'WS66-99',
  title: input.title,
  body: input.body
}))
const openSideCardMock = vi.fn()

vi.stubGlobal('useToast', () => ({ add: addToastMock }))

vi.mock('@renderer/stores/chat', () => ({
  useChatStore: () => ({
    spaceConversationId: 'conv-1',
    sortedConversations: [{ id: 'conv-1' }],
    createConversation: vi.fn(async () => 'conv-1'),
    draftFor: draftForMock,
    setDraftFor: setDraftForMock
  })
}))

vi.mock('@renderer/stores/contextCards', () => ({
  useContextCardsStore: () => ({
    add: addContextCardMock
  })
}))

vi.mock('@renderer/stores/kanban', () => ({
  useKanbanStore: () => ({
    createCard: createCardMock
  })
}))

vi.mock('@renderer/stores/layout', () => ({
  useLayoutStore: () => ({
    openConversationPanel: openConversationPanelMock,
    ensurePanel: ensurePanelMock
  })
}))

vi.mock('@renderer/composables/useKanbanSidePanel', () => ({
  useKanbanSidePanel: () => ({
    openCard: openSideCardMock
  })
}))

vi.mock('@renderer/composables/usePreviewRoot', () => ({
  resolvePreviewRoot: () => '/repo'
}))

import { useBrowserReviewDispatch } from '../useBrowserReviewDispatch'

describe('useBrowserReviewDispatch micro-recording frames', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    shownSpaceId.value = 'space-a'
    vi.clearAllMocks()

    Object.assign(globalThis, {
      window: {
        kleron: {
          preview: {
            readRecordingFrameDataUri: vi.fn(async () => ({
              dataUri: 'data:image/jpeg;base64,FULLFRAME'
            }))
          }
        },
        api: {
          attachmentsWriteImage: vi.fn(async () => '/tmp/kleron-attachments/durable-0.jpg')
        }
      },
      document: {
        querySelector: vi.fn(() => null)
      }
    })
  })

  it('pins promoted data-URI image ContextCards and substitutes durable paths for Chat', async () => {
    const tray = useBrowserReviewTrayStore()
    tray.addItem({
      id: 'rec-1',
      recordingId: 'rec-1',
      index: 1,
      kind: 'micro-recording',
      note: 'Flicker on hover',
      fps: 10,
      durationMs: 2000,
      scope: 'region',
      cropRect: { x: 10, y: 20, w: 300, h: 150 },
      annotatedFrames: [
        {
          frameIndex: 4,
          timestampMs: 400,
          imagePath: '/tmp/kleron-micro-recordings/rec-1/frame-0004.jpg',
          caption: 'Mid flicker',
          thumbDataUri: 'data:image/jpeg;base64,THUMB'
        }
      ],
      correlatedEvents: [{ timestampMs: 410, source: 'console', summary: 'Warn/Error' }],
      pageUrl: 'http://localhost:5173/app',
      createdAt: 1
    })

    const { sendReviewTrayToChat } = useBrowserReviewDispatch()
    const ok = await sendReviewTrayToChat({ spaceId: 'space-a' })
    expect(ok).toBe(true)

    expect(setDraftForMock).toHaveBeenCalledTimes(1)
    const draft = setDraftForMock.mock.calls[0][1] as string
    expect(draft).toContain('/tmp/kleron-attachments/durable-0.jpg')
    expect(draft).not.toContain('/tmp/kleron-micro-recordings/rec-1/frame-0004.jpg')

    expect(addContextCardMock).toHaveBeenCalledTimes(1)
    const [card, convId] = addContextCardMock.mock.calls[0]
    expect(convId).toBe('conv-1')
    expect(card.type).toBe('image')
    expect(card.content).toBe('data:image/jpeg;base64,FULLFRAME')
    expect(card.source.metadata.category).toBe('image')
    expect(card.source.metadata.filePath).toBe('/tmp/kleron-attachments/durable-0.jpg')
  })

  it('substitutes durable frame paths when creating a Kanban card', async () => {
    const tray = useBrowserReviewTrayStore()
    tray.addItem({
      id: 'rec-2',
      recordingId: 'rec-2',
      index: 1,
      kind: 'micro-recording',
      note: 'Layout jump',
      fps: 15,
      durationMs: 1500,
      scope: 'viewport',
      annotatedFrames: [
        {
          frameIndex: 0,
          timestampMs: 0,
          imagePath: '/tmp/kleron-micro-recordings/rec-2/frame-0000.jpg',
          caption: 'Start'
        }
      ],
      correlatedEvents: [],
      pageUrl: 'http://localhost:5173/app',
      createdAt: 2
    })

    const { createKanbanCardFromReviewTray } = useBrowserReviewDispatch()
    const created = await createKanbanCardFromReviewTray({ spaceId: 'space-a' })
    expect(created).not.toBeNull()
    expect(createCardMock).toHaveBeenCalledTimes(1)
    const body = createCardMock.mock.calls[0][0].body
    expect(body).toContain('/tmp/kleron-attachments/durable-0.jpg')
    expect(body).not.toContain('/tmp/kleron-micro-recordings/rec-2/frame-0000.jpg')
  })
})
