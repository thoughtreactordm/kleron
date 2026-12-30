import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import type { AnnotationOverlayTheme } from '@shared/preview/annotations'
import type {
  CommitMicroRecordingRequest,
  MicroRecordingClip,
  RecordingRegionSelectedEvent,
  RecordingStoppedEvent,
  StartMicroRecordingRequest,
  StartRecordingRegionSelectRequest
} from '@shared/preview/recording'

const notifyErrorMock = vi.fn()
const addToastMock = vi.fn()

vi.stubGlobal('useToast', () => ({ add: addToastMock }))

vi.mock('@renderer/utils/notifyError', () => ({
  notifyError: (...args: unknown[]) => notifyErrorMock(...args)
}))

vi.mock('@renderer/stores/preview', () => ({
  usePreviewStore: () => ({
    pickerActive: false,
    exitPickerMode: vi.fn(async () => {})
  })
}))

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: (key: string) => {
      if (key === 'browser.microRecordingFps') return 10
      if (key === 'browser.microRecordingMaxSeconds') return 10
      return undefined
    }
  })
}))

import { useBrowserRecordingStore } from '../browserRecording'
import { useBrowserReviewTrayStore } from '../browserReviewTray'

const SAMPLE_THEME: AnnotationOverlayTheme = {
  mode: 'dark',
  primaryHex: '#3b82f6',
  primaryStrongHex: '#60a5fa',
  primaryRgb: { r: 59, g: 130, b: 246 },
  textHex: '#f59e0b',
  textStrongHex: '#fbbf24',
  textRgb: { r: 245, g: 158, b: 11 },
  surfaceHex: '#111827',
  surfaceElevatedHex: '#1f2937',
  borderHex: '#374151',
  textBaseHex: '#f9fafb',
  textMutedHex: '#9ca3af',
  onPrimaryHex: '#ffffff',
  onTextHex: '#111827',
  fontSans: 'sans-serif',
  fontMono: 'monospace',
  radius: '6px'
}

describe('useBrowserRecordingStore structured-clone IPC safety', () => {
  let onRegionSelectedCb: ((event: RecordingRegionSelectedEvent) => void) | null = null
  let onStoppedCb: ((event: RecordingStoppedEvent) => void) | null = null
  let startRegionSelectMock: ReturnType<typeof vi.fn>
  let startMicroRecordingMock: ReturnType<typeof vi.fn>
  let commitMicroRecordingMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    setActivePinia(createPinia())
    shownSpaceId.value = 'space-a'
    notifyErrorMock.mockClear()
    addToastMock.mockClear()

    startRegionSelectMock = vi.fn(
      async (_sessionId: string, req: StartRecordingRegionSelectRequest) => {
        // Mirror Electron ipcRenderer.invoke structured clone semantics.
        structuredClone(req)
      }
    )
    startMicroRecordingMock = vi.fn(async (_sessionId: string, req: StartMicroRecordingRequest) => {
      structuredClone(req)
      return {
        recordingId: 'rec-region-1234',
        startedAt: 1000,
        fps: req.fps ?? 10,
        maxSeconds: req.maxSeconds ?? 10,
        scope: req.scope,
        cropRect: req.cropRect
      }
    })
    commitMicroRecordingMock = vi.fn(
      async (_sessionId: string, req: CommitMicroRecordingRequest) => {
        structuredClone(req)
        return {
          item: {
            id: req.recordingId,
            recordingId: req.recordingId,
            kind: 'micro-recording' as const,
            note: req.note,
            fps: 10 as const,
            durationMs: 1200,
            scope: 'region' as const,
            annotatedFrames: [],
            correlatedEvents: [],
            createdAt: 2200
          }
        }
      }
    )

    Object.assign(globalThis, {
      window: {
        kleron: {
          preview: {
            startRecordingRegionSelect: startRegionSelectMock,
            cancelRecordingRegionSelect: vi.fn(async () => {}),
            startMicroRecording: startMicroRecordingMock,
            stopMicroRecording: vi.fn(async () => ({ clip: null })),
            cancelMicroRecording: vi.fn(async () => {}),
            commitMicroRecording: commitMicroRecordingMock,
            discardMicroRecording: vi.fn(async () => {}),
            onRecordingRegionSelected: (cb: (event: RecordingRegionSelectedEvent) => void) => {
              onRegionSelectedCb = cb
              return () => {}
            },
            onRecordingRegionCancelled: () => () => {},
            onRecordingProgress: () => () => {},
            onRecordingStopped: (cb: (event: RecordingStoppedEvent) => void) => {
              onStoppedCb = cb
              return () => {}
            }
          }
        }
      }
    })
  })

  it('unwraps reactive theme, cropRect, viewport, and keyframes before IPC calls', async () => {
    const store = useBrowserRecordingStore()
    const reactiveTheme = reactive(structuredClone(SAMPLE_THEME))

    const startedSelect = await store.startRegionSelect('sess-1', {
      spaceId: 'space-a',
      theme: reactiveTheme
    })
    expect(startedSelect).toBe(true)
    expect(startRegionSelectMock).toHaveBeenCalledTimes(1)
    expect(notifyErrorMock).not.toHaveBeenCalled()

    // Simulate marquee completion coming back from main process; `slot.theme`
    // is read through Vue's reactive Proxy and must still structuredClone cleanly.
    expect(onRegionSelectedCb).not.toBeNull()
    onRegionSelectedCb!({
      sessionId: 'sess-1',
      rect: { x: 20, y: 30, w: 320, h: 180 },
      viewport: { width: 1280, height: 720 }
    })

    await vi.waitFor(() => {
      expect(startMicroRecordingMock).toHaveBeenCalledTimes(1)
    })
    expect(notifyErrorMock).not.toHaveBeenCalled()
    expect(store.stateFor('space-a').phase).toBe('recording')

    const clip: MicroRecordingClip = {
      recordingId: 'rec-region-1234',
      sessionId: 'sess-1',
      tabId: 'tab-1',
      pageUrl: 'http://localhost:5173/',
      scope: 'region',
      cropRect: { x: 20, y: 30, w: 320, h: 180 },
      fps: 10,
      durationMs: 1200,
      startedAt: 1000,
      frames: [
        {
          frameIndex: 0,
          timestampMs: 0,
          width: 320,
          height: 180,
          thumbDataUri: 'data:image/jpeg;base64,AAA'
        }
      ],
      correlatedEvents: []
    }
    onStoppedCb!({ sessionId: 'sess-1', reason: 'manual', clip })
    expect(store.stateFor('space-a').phase).toBe('scrubbing')

    const committed = await store.commitPendingClip(
      {
        keyframes: reactive([{ frameIndex: 0, caption: 'Start' }]),
        note: 'Region test',
        contactSheet: reactive({
          dataUri: 'data:image/jpeg;base64,SHEET',
          thumbDataUri: 'data:image/jpeg;base64,THUMB',
          frameIndex: 0,
          timestampMs: 0,
          caption: 'Contact sheet (1 frame)'
        })
      },
      'space-a'
    )
    expect(committed).toBe(true)
    expect(commitMicroRecordingMock).toHaveBeenCalledTimes(1)
    expect(commitMicroRecordingMock.mock.calls[0][1].contactSheet).toEqual({
      dataUri: 'data:image/jpeg;base64,SHEET',
      thumbDataUri: 'data:image/jpeg;base64,THUMB',
      frameIndex: 0,
      timestampMs: 0,
      caption: 'Contact sheet (1 frame)'
    })
    expect(useBrowserReviewTrayStore().itemsFor('space-a')).toHaveLength(1)
    expect(notifyErrorMock).not.toHaveBeenCalled()
  })
})
