import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NativeImage } from 'electron'
import type { MicroRecordingClip } from '@shared/preview/recording'
import type { InsightBatchItem } from '@shared/preview/insights'
import {
  MicroRecordingController,
  RecordingInsightsCollector,
  type MicroRecordingControllerManager,
  type MicroRecordingEventSink
} from './microRecordingController'

function makeFakeImage(width: number, height: number, tag: string): NativeImage {
  const mk = (w: number, h: number): NativeImage =>
    ({
      isEmpty: () => false,
      getSize: () => ({ width: w, height: h }),
      resize: (opts: { width?: number; height?: number }) =>
        mk(opts.width ?? w, opts.height ?? Math.round((h * (opts.width ?? w)) / w)),
      toJPEG: (q: number) => Buffer.from(`jpg:${tag}:${w}x${h}:q${q}`)
    }) as unknown as NativeImage
  return mk(width, height)
}

function makeFakeManager(): {
  manager: MicroRecordingControllerManager
  commands: Array<{ sessionId: string; method: string; params?: object }>
  emitCdp: (method: string, params: unknown) => void
} {
  const commands: Array<{ sessionId: string; method: string; params?: object }> = []
  const listeners = new Set<(method: string, params: unknown) => void>()

  const manager: MicroRecordingControllerManager = {
    async sendCommand<T = unknown>(sessionId: string, method: string, params?: object): Promise<T> {
      commands.push({ sessionId, method, params })
      return {} as T
    },
    async enableDomain() {
      // No-op in fake manager.
    },
    async disableDomain() {
      // No-op in fake manager.
    },
    onCdpEvent(_sessionId, listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getActiveViewMetrics() {
      return {
        bounds: { x: 0, y: 0, width: 1000, height: 600 },
        visible: true,
        tabId: 'tab-1',
        pageUrl: 'http://localhost:5173/dashboard'
      }
    },
    async captureViewFrame() {
      return makeFakeImage(1000, 600, 'default')
    }
  }

  return {
    manager,
    commands,
    emitCdp(method, params) {
      for (const listener of listeners) {
        listener(method, params)
      }
    }
  }
}

describe('RecordingInsightsCollector', () => {
  it('correlates console errors, uncaught exceptions, and failed/4xx+ network events with relative ms', () => {
    const collector = new RecordingInsightsCollector(1000)

    // Ignored console.log
    collector.ingest(
      {
        kind: 'event',
        event: {
          id: 'e1',
          sessionId: 's1',
          timestamp: 1100,
          category: 'console',
          severity: 'info',
          summary: 'normal log',
          detail: { category: 'console', level: 'log', args: ['normal log'] }
        }
      },
      1100
    )

    // Console error
    collector.ingest(
      {
        kind: 'event',
        event: {
          id: 'e2',
          sessionId: 's1',
          timestamp: 1250,
          category: 'console',
          severity: 'error',
          summary: 'Hydration mismatch',
          detail: { category: 'console', level: 'error', args: ['Hydration mismatch'] }
        }
      },
      1250
    )

    // Uncaught exception
    collector.ingest(
      {
        kind: 'event',
        event: {
          id: 'e3',
          sessionId: 's1',
          timestamp: 1400,
          category: 'error',
          severity: 'error',
          summary: 'TypeError: x is undefined',
          detail: { category: 'error', message: 'x is undefined' }
        }
      },
      1400
    )

    // Network request started in window, later returned 500
    collector.ingest(
      {
        kind: 'event',
        event: {
          id: 'n1',
          sessionId: 's1',
          timestamp: 1150,
          category: 'network',
          severity: 'info',
          summary: 'POST http://localhost:5173/api/save',
          detail: {
            category: 'network',
            requestId: 'r1',
            method: 'POST',
            url: 'http://localhost:5173/api/save'
          }
        }
      },
      1150
    )
    collector.ingest(
      {
        kind: 'update',
        update: {
          id: 'n1',
          patch: {
            severity: 'error',
            summary: '500 http://localhost:5173/api/save',
            detail: { status: 500 }
          }
        }
      },
      1600
    )

    // Network request that started before t0 and failed during [t0, t1]
    collector.ingest(
      {
        kind: 'update',
        update: {
          id: 'n-pre',
          patch: {
            severity: 'error',
            summary: '(failed) net::ERR_CONNECTION_REFUSED',
            detail: { failed: true, failureText: 'net::ERR_CONNECTION_REFUSED' }
          }
        }
      },
      1800
    )

    expect(collector.errorCount).toBe(4)
    expect(collector.finalize(1700)).toEqual([
      { timestampMs: 250, source: 'console', summary: 'Hydration mismatch' },
      { timestampMs: 400, source: 'error', summary: 'TypeError: x is undefined' },
      {
        timestampMs: 600,
        source: 'network',
        summary: 'POST http://localhost:5173/api/save — 500'
      },
      {
        timestampMs: 800,
        source: 'network',
        summary: '(failed) net::ERR_CONNECTION_REFUSED'
      }
    ])

    // Finalizing with a shorter duration clamps timestamps into [0, durationMs]
    expect(collector.finalize(700)[3].timestampMs).toBe(700)
  })
})

describe('MicroRecordingController', () => {
  let tempDir: string
  let fakeTime: number
  let insightListener: ((item: InsightBatchItem) => void) | null
  let unsubscribedInsights: boolean
  let events: {
    selected: unknown[]
    cancelled: unknown[]
    progress: unknown[]
    stopped: unknown[]
  }
  let sink: MicroRecordingEventSink

  beforeEach(async () => {
    vi.useFakeTimers()
    tempDir = await mkdtemp(join(tmpdir(), 'kleron-rec-test-'))
    fakeTime = 10_000
    insightListener = null
    unsubscribedInsights = false
    events = { selected: [], cancelled: [], progress: [], stopped: [] }
    sink = {
      onRegionSelected: (e) => events.selected.push(e),
      onRegionCancelled: (e) => events.cancelled.push(e),
      onProgress: (e) => events.progress.push(e),
      onStopped: (e) => events.stopped.push(e)
    }
  })

  afterEach(async () => {
    vi.useRealTimers()
    await rm(tempDir, { recursive: true, force: true })
  })

  it('captures viewport frames, correlates insights, commits only keyframes, and cleans up', async () => {
    const { manager, commands } = makeFakeManager()
    let frameSeq = 0
    const captureFrame = vi.fn(async () => {
      frameSeq += 1
      return makeFakeImage(1600, 900, `f${frameSeq}`)
    })

    const controller = new MicroRecordingController({
      manager,
      sink,
      tempBaseDir: tempDir,
      now: () => fakeTime,
      captureFrame,
      getInsightsBridge: () => ({
        async subscribeRecording(_sid, listener) {
          insightListener = listener
          return async () => {
            unsubscribedInsights = true
            insightListener = null
          }
        }
      })
    })

    const started = await controller.startRecording('sess-1', {
      scope: 'viewport',
      fps: 10,
      maxSeconds: 3
    })
    expect(started.fps).toBe(10)
    expect(started.maxSeconds).toBe(3)
    expect(started.scope).toBe('viewport')

    // Let frame 0 complete and advance 3 more ticks (100ms apart)
    await vi.advanceTimersByTimeAsync(0)
    insightListener?.({
      kind: 'event',
      event: {
        id: 'err-1',
        sessionId: 'sess-1',
        timestamp: 10_120,
        category: 'console',
        severity: 'error',
        summary: 'Boom!',
        detail: { category: 'console', level: 'error', args: ['Boom!'] }
      }
    })
    fakeTime += 100
    await vi.advanceTimersByTimeAsync(100)
    fakeTime += 100
    await vi.advanceTimersByTimeAsync(100)
    fakeTime += 100
    await vi.advanceTimersByTimeAsync(100)

    const clip = await controller.stopRecording('sess-1', 'manual', false)
    expect(clip).not.toBeNull()
    expect(unsubscribedInsights).toBe(true)
    expect(
      commands.some(
        (c) =>
          c.method === 'Runtime.evaluate' &&
          JSON.stringify(c.params).includes('startCursorTracker()')
      )
    ).toBe(true)
    expect(
      commands.some(
        (c) => c.method === 'Runtime.evaluate' && JSON.stringify(c.params).includes('clear()')
      )
    ).toBe(true)
    expect(clip!.frames.length).toBeGreaterThanOrEqual(4)
    // Width should be scaled down to max 1280px
    expect(clip!.frames[0].width).toBe(1280)
    expect(clip!.frames[0].thumbDataUri.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(clip!.correlatedEvents).toEqual([
      { timestampMs: 120, source: 'console', summary: 'Boom!' }
    ])

    const fullFrame = controller.getFrame(clip!.recordingId, 1)
    expect(fullFrame.dataUri.startsWith('data:image/jpeg;base64,')).toBe(true)

    // Commit only frame 0 and frame 2
    const committed = await controller.commitRecording({
      recordingId: clip!.recordingId,
      keyframes: [
        { frameIndex: 2, caption: 'After boom' },
        { frameIndex: 0, caption: 'Before boom' }
      ],
      note: 'Saw console error'
    })

    expect(committed.item.annotatedFrames).toHaveLength(2)
    expect(committed.item.annotatedFrames[0].frameIndex).toBe(0)
    expect(committed.item.annotatedFrames[0].caption).toBe('Before boom')
    expect(committed.item.annotatedFrames[1].frameIndex).toBe(2)

    const bytes = await readFile(committed.item.annotatedFrames[0].imagePath)
    expect(bytes.toString('utf8')).toContain('jpg:f1:1280x720')

    // Pending buffer is freed immediately after commit
    expect(() => controller.getFrame(clip!.recordingId, 0)).toThrow()

    // Can read committed frame back as data URI
    const readBack = await controller.readCommittedFrameDataUri(
      clip!.recordingId,
      committed.item.annotatedFrames[0].imagePath
    )
    expect(readBack?.startsWith('data:image/jpeg;base64,')).toBe(true)

    // Rejects path traversal / foreign paths
    await expect(
      controller.readCommittedFrameDataUri(clip!.recordingId, '/etc/passwd.jpg')
    ).rejects.toThrow()
    await expect(controller.cleanupRecording('../escape')).rejects.toThrow()

    // Cleanup removes temp directory
    await controller.cleanupRecording(clip!.recordingId)
    await expect(stat(join(tempDir, clip!.recordingId))).rejects.toThrow()
  })

  it('auto-stops region recording at maxSeconds cap and clears passive outline', async () => {
    const { manager, commands } = makeFakeManager()
    const captureFrame = vi.fn(async () => makeFakeImage(200, 100, 'crop'))

    const controller = new MicroRecordingController({
      manager,
      sink,
      tempBaseDir: tempDir,
      now: () => fakeTime,
      captureFrame,
      getInsightsBridge: () => null
    })

    await controller.startRecording('sess-1', {
      scope: 'region',
      fps: 10,
      maxSeconds: 3,
      cropRect: { x: 100, y: 50, w: 200, h: 100 },
      viewport: { width: 1000, height: 600 }
    })

    // First capture uses computed DIP crop rect
    await vi.advanceTimersByTimeAsync(0)
    expect(captureFrame).toHaveBeenCalledWith('sess-1', {
      x: 100,
      y: 50,
      width: 200,
      height: 100
    })

    // Advance past 3s cap
    fakeTime += 3050
    await vi.advanceTimersByTimeAsync(150)

    expect(events.stopped).toHaveLength(1)
    expect((events.stopped[0] as { reason: string }).reason).toBe('max-duration')
    expect(
      commands.some(
        (c) =>
          c.method === 'Runtime.evaluate' &&
          JSON.stringify(c.params).includes('showRecordingOutline')
      )
    ).toBe(true)
    expect(
      commands.some(
        (c) =>
          c.method === 'Runtime.evaluate' &&
          JSON.stringify(c.params).includes('startCursorTracker()')
      )
    ).toBe(true)
    expect(
      commands.some(
        (c) => c.method === 'Runtime.evaluate' && JSON.stringify(c.params).includes('clear()')
      )
    ).toBe(true)

    // Re-applies cursor tracker + region outline after navigation during an active clip
    commands.length = 0
    await controller.startRecording('sess-1', {
      scope: 'region',
      fps: 10,
      maxSeconds: 3,
      cropRect: { x: 10, y: 10, w: 120, h: 80 },
      viewport: { width: 1000, height: 600 }
    })
    commands.length = 0
    controller.handleNavigated('sess-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(
      commands.some(
        (c) =>
          c.method === 'Runtime.evaluate' &&
          JSON.stringify(c.params).includes('showRecordingOutline')
      )
    ).toBe(true)
    expect(
      commands.some(
        (c) =>
          c.method === 'Runtime.evaluate' &&
          JSON.stringify(c.params).includes('startCursorTracker()')
      )
    ).toBe(true)
    await controller.cancelRecording('sess-1')
  })

  it('forwards marquee-selected and marquee-cancelled binding events from overlay', async () => {
    const { manager, emitCdp } = makeFakeManager()
    const controller = new MicroRecordingController({
      manager,
      sink,
      tempBaseDir: tempDir,
      getInsightsBridge: () => null
    })

    await controller.startRegionSelect('sess-1')
    emitCdp('Runtime.bindingCalled', {
      name: '__kleronRecordingEmit',
      payload: JSON.stringify({
        kind: 'marquee-selected',
        rect: { x: 20, y: 30, w: 240, h: 180 },
        viewport: { width: 1280, height: 720 }
      })
    })
    expect(events.selected).toEqual([
      {
        sessionId: 'sess-1',
        rect: { x: 20, y: 30, w: 240, h: 180 },
        viewport: { width: 1280, height: 720 }
      }
    ])

    await controller.startRegionSelect('sess-1')
    emitCdp('Runtime.bindingCalled', {
      name: '__kleronRecordingEmit',
      payload: JSON.stringify({ kind: 'marquee-cancelled' })
    })
    expect(events.cancelled).toEqual([{ sessionId: 'sess-1' }])
  })

  it('allows starting viewport recording while view is transiently hidden (menu/palette closing)', async () => {
    const { manager } = makeFakeManager()
    let visible = false
    manager.getActiveViewMetrics = () => ({
      bounds: { x: 0, y: 0, width: 1000, height: 600 },
      visible,
      tabId: 'tab-1',
      pageUrl: 'http://localhost:5173/dashboard'
    })
    let frameCount = 0
    const captureFrame = vi.fn(async () => {
      if (!visible) return null
      frameCount += 1
      return makeFakeImage(1000, 600, `vis${frameCount}`)
    })

    const controller = new MicroRecordingController({
      manager,
      sink,
      tempBaseDir: tempDir,
      now: () => fakeTime,
      captureFrame,
      getInsightsBridge: () => null
    })

    const started = await controller.startRecording('sess-1', {
      scope: 'viewport',
      fps: 10,
      maxSeconds: 3
    })
    expect(started.scope).toBe('viewport')

    // First tick runs while dropdown/palette is still closing (visible = false)
    await vi.advanceTimersByTimeAsync(0)
    expect(frameCount).toBe(0)

    // Overlay closes, view becomes visible again on next ticks
    visible = true
    fakeTime += 100
    await vi.advanceTimersByTimeAsync(100)
    fakeTime += 100
    await vi.advanceTimersByTimeAsync(100)

    const clip = await controller.stopRecording('sess-1', 'manual', false)
    expect(clip).not.toBeNull()
    expect(clip!.frames.length).toBeGreaterThanOrEqual(2)
  })

  it('commits contact sheet alone or with pinned close-ups and rejects non-JPEG data URIs', async () => {
    const { manager } = makeFakeManager()
    const controller = new MicroRecordingController({
      manager,
      sink,
      tempBaseDir: tempDir,
      now: () => fakeTime,
      captureFrame: vi.fn(async () => makeFakeImage(800, 600, 'sheet')),
      getInsightsBridge: () => null
    })

    const startAndStop = async (): Promise<MicroRecordingClip> => {
      await controller.startRecording('sess-1', { scope: 'viewport', fps: 10, maxSeconds: 3 })
      await vi.advanceTimersByTimeAsync(0)
      fakeTime += 100
      await vi.advanceTimersByTimeAsync(100)
      fakeTime += 100
      await vi.advanceTimersByTimeAsync(100)
      const clip = await controller.stopRecording('sess-1', 'manual', false)
      expect(clip).not.toBeNull()
      return clip!
    }

    const sheetB64 = Buffer.from('FAKE_JPEG_SHEET').toString('base64')
    const sheetDataUri = `data:image/jpeg;base64,${sheetB64}`

    // Rejects invalid MIME
    const clipBad = await startAndStop()
    await expect(
      controller.commitRecording({
        recordingId: clipBad.recordingId,
        keyframes: [],
        note: 'bad',
        contactSheet: {
          dataUri: 'data:image/png;base64,AAAA',
          frameIndex: 0,
          timestampMs: 0,
          caption: 'Bad sheet'
        }
      })
    ).rejects.toThrow()
    await controller.discardRecording(clipBad.recordingId)

    // Contact sheet only — must NOT auto-sample 3 extra Start/Mid/End frames
    const clipOnly = await startAndStop()
    const committedOnly = await controller.commitRecording({
      recordingId: clipOnly.recordingId,
      keyframes: [],
      note: 'Full motion',
      contactSheet: {
        dataUri: sheetDataUri,
        thumbDataUri: sheetDataUri,
        frameIndex: 0,
        timestampMs: 0,
        caption: 'Contact sheet (3 frames)'
      }
    })
    expect(committedOnly.item.annotatedFrames).toHaveLength(1)
    expect(committedOnly.item.annotatedFrames[0].imagePath.endsWith('contact-sheet.jpg')).toBe(true)
    const readBack = await controller.readCommittedFrameDataUri(
      clipOnly.recordingId,
      committedOnly.item.annotatedFrames[0].imagePath
    )
    expect(readBack).toBe(sheetDataUri)
    await controller.cleanupRecording(clipOnly.recordingId)
    await expect(stat(join(tempDir, clipOnly.recordingId))).rejects.toThrow()

    // Contact sheet + 1 pinned close-up frame
    const clipBoth = await startAndStop()
    const committedBoth = await controller.commitRecording({
      recordingId: clipBoth.recordingId,
      keyframes: [{ frameIndex: 1, caption: 'Close-up' }],
      note: 'Motion + detail',
      contactSheet: {
        dataUri: sheetDataUri,
        frameIndex: 0,
        timestampMs: 0,
        caption: 'Contact sheet'
      }
    })
    expect(committedBoth.item.annotatedFrames).toHaveLength(2)
    expect(committedBoth.item.annotatedFrames[0].imagePath.endsWith('contact-sheet.jpg')).toBe(true)
    expect(committedBoth.item.annotatedFrames[1].frameIndex).toBe(1)
    expect(committedBoth.item.annotatedFrames[1].caption).toBe('Close-up')
    await controller.cleanupRecording(clipBoth.recordingId)
  })
})
