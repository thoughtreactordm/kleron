// =============================================================================
// Browser Micro-Recording Store (WS66-5, BR8)
// =============================================================================
// Space-scoped Pinia store coordinating viewport and marquee-region 10/15 Hz
// micro-recordings, scrubber clip state, keyframe commit into the Review Tray,
// and deterministic cleanup when cancelled, discarded, or on space close.
// =============================================================================

import { defineStore } from 'pinia'
import { toRaw } from 'vue'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'
import { notifyError } from '@renderer/utils/notifyError'
import { spaceSlots, type SlotKey } from '@renderer/composables/spaceScope'
import { useBrowserReviewTrayStore } from './browserReviewTray'
import { usePreviewStore } from './preview'
import { useSettingsStore } from './settings'
import type { AnnotationOverlayTheme, BrowserAnnotationRect } from '@shared/preview/annotations'
import {
  MICRO_RECORDING_DEFAULT_FPS,
  MICRO_RECORDING_DEFAULT_SECONDS,
  clampMicroRecordingFps,
  clampMicroRecordingMaxSeconds,
  type MicroRecordingClip,
  type MicroRecordingContactSheetInput,
  type MicroRecordingFps,
  type MicroRecordingKeyframeInput,
  type MicroRecordingPhase,
  type MicroRecordingScope,
  type MicroRecordingViewportSize
} from '@shared/preview/recording'

interface BrowserRecordingSlot {
  phase: MicroRecordingPhase
  sessionId: string | null
  recordingId: string | null
  scope: MicroRecordingScope | null
  fps: MicroRecordingFps
  maxSeconds: number
  startedAt: number | null
  cropRect: BrowserAnnotationRect | null
  frameCount: number
  elapsedMs: number
  correlatedErrorCount: number
  pendingClip: MicroRecordingClip | null
  theme: AnnotationOverlayTheme | null
}

function emptySlot(): BrowserRecordingSlot {
  return {
    phase: 'idle',
    sessionId: null,
    recordingId: null,
    scope: null,
    fps: MICRO_RECORDING_DEFAULT_FPS,
    maxSeconds: MICRO_RECORDING_DEFAULT_SECONDS,
    startedAt: null,
    cropRect: null,
    frameCount: 0,
    elapsedMs: 0,
    correlatedErrorCount: 0,
    pendingClip: null,
    theme: null
  }
}

function resetSlotState(slot: BrowserRecordingSlot): void {
  slot.phase = 'idle'
  slot.sessionId = null
  slot.recordingId = null
  slot.scope = null
  slot.startedAt = null
  slot.cropRect = null
  slot.frameCount = 0
  slot.elapsedMs = 0
  slot.correlatedErrorCount = 0
  slot.pendingClip = null
  slot.theme = null
}

function toPlain<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  const raw = toRaw(value)
  if (Array.isArray(raw)) {
    return raw.map((item) => toPlain(item)) as unknown as T
  }
  const proto = Object.getPrototypeOf(raw)
  if (proto === Object.prototype || proto === null) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = toPlain(v)
    }
    return out as T
  }
  return raw
}

const DEFAULT_IDLE_SLOT: BrowserRecordingSlot = Object.freeze(emptySlot())

let eventsSubscribed = false

export const useBrowserRecordingStore = defineStore('browserRecording', () => {
  const slots = spaceSlots<BrowserRecordingSlot>(emptySlot)
  const toast = useToast()

  const phase = slots.field('phase')
  const sessionId = slots.field('sessionId')
  const recordingId = slots.field('recordingId')
  const scope = slots.field('scope')
  const fps = slots.field('fps')
  const maxSeconds = slots.field('maxSeconds')
  const startedAt = slots.field('startedAt')
  const cropRect = slots.field('cropRect')
  const frameCount = slots.field('frameCount')
  const elapsedMs = slots.field('elapsedMs')
  const correlatedErrorCount = slots.field('correlatedErrorCount')
  const pendingClip = slots.field('pendingClip')

  function slotFor(spaceId?: SlotKey): BrowserRecordingSlot {
    return spaceId == null ? slots.shown : slots.for(spaceId)
  }

  function stateFor(spaceId?: SlotKey): BrowserRecordingSlot {
    return spaceId == null ? slots.shown : (slots.peek(spaceId) ?? DEFAULT_IDLE_SLOT)
  }

  function findSlotBySessionAndPhase(
    targetSessionId: string,
    phases: readonly MicroRecordingPhase[]
  ): { key: SlotKey; slot: BrowserRecordingSlot } | null {
    for (const [key, slot] of slots.each()) {
      if (slot.sessionId === targetSessionId && phases.includes(slot.phase)) {
        return { key, slot }
      }
    }
    return null
  }

  function readSettings(): { fps: MicroRecordingFps; maxSeconds: number } {
    const settingsStore = useSettingsStore()
    return {
      fps: clampMicroRecordingFps(settingsStore.get('browser.microRecordingFps')),
      maxSeconds: clampMicroRecordingMaxSeconds(
        settingsStore.get('browser.microRecordingMaxSeconds')
      )
    }
  }

  async function exitCompetingModes(targetSessionId: string, spaceId?: SlotKey): Promise<void> {
    const previewStore = usePreviewStore()
    if (previewStore.pickerActive) {
      await previewStore.exitPickerMode()
    }
    const reviewTrayStore = useBrowserReviewTrayStore()
    if (reviewTrayStore.annotateModeFor(spaceId) !== 'off') {
      const bridge = window.kleron?.preview
      if (bridge?.setAnnotateMode) {
        await bridge.setAnnotateMode(targetSessionId, { mode: 'off' }).catch(() => {
          // Annotation mode may already be off or navigating.
        })
      }
      reviewTrayStore.setAnnotateModeState('off', spaceId)
    }
  }

  async function startRecordingInternal(
    targetSessionId: string,
    opts: {
      spaceId?: SlotKey
      scope: MicroRecordingScope
      cropRect?: BrowserAnnotationRect
      viewport?: MicroRecordingViewportSize
      theme?: AnnotationOverlayTheme
    }
  ): Promise<boolean> {
    const bridge = window.kleron?.preview
    if (!bridge?.startMicroRecording) {
      notifyError({
        title: "Couldn't start micro-recording",
        description: 'The Browser recording bridge is unavailable.'
      })
      return false
    }

    const slot = slotFor(opts.spaceId)
    const { fps: nextFps, maxSeconds: nextMaxSeconds } = readSettings()

    try {
      await exitCompetingModes(targetSessionId, opts.spaceId)
      const plainTheme = opts.theme ? toPlain(opts.theme) : undefined
      const plainCropRect = opts.cropRect ? toPlain(opts.cropRect) : undefined
      const plainViewport = opts.viewport ? toPlain(opts.viewport) : undefined
      const res = await bridge.startMicroRecording(targetSessionId, {
        scope: opts.scope,
        fps: nextFps,
        maxSeconds: nextMaxSeconds,
        ...(plainCropRect ? { cropRect: plainCropRect } : {}),
        ...(plainViewport ? { viewport: plainViewport } : {}),
        ...(plainTheme ? { theme: plainTheme } : {})
      })
      slot.phase = 'recording'
      slot.sessionId = targetSessionId
      slot.recordingId = res.recordingId
      slot.scope = res.scope
      slot.fps = res.fps
      slot.maxSeconds = res.maxSeconds
      slot.startedAt = res.startedAt
      slot.cropRect = res.cropRect ?? null
      slot.frameCount = 0
      slot.elapsedMs = 0
      slot.correlatedErrorCount = 0
      slot.pendingClip = null
      slot.theme = plainTheme ?? null
      return true
    } catch (error) {
      resetSlotState(slot)
      notifyError({ title: "Couldn't start micro-recording", error })
      return false
    }
  }

  function subscribeEvents(): void {
    if (eventsSubscribed) return
    const bridge = window.kleron?.preview
    if (
      !bridge?.onRecordingRegionSelected ||
      !bridge?.onRecordingRegionCancelled ||
      !bridge?.onRecordingProgress ||
      !bridge?.onRecordingStopped
    ) {
      return
    }
    eventsSubscribed = true

    bridge.onRecordingRegionSelected((event) => {
      const match = findSlotBySessionAndPhase(event.sessionId, ['selecting-region'])
      if (!match) return
      void startRecordingInternal(event.sessionId, {
        spaceId: match.key,
        scope: 'region',
        cropRect: event.rect,
        viewport: event.viewport,
        theme: match.slot.theme ?? undefined
      })
    })

    bridge.onRecordingRegionCancelled((event) => {
      const match = findSlotBySessionAndPhase(event.sessionId, ['selecting-region'])
      if (!match) return
      resetSlotState(match.slot)
    })

    bridge.onRecordingProgress((event) => {
      const match = findSlotBySessionAndPhase(event.sessionId, ['recording'])
      if (!match || match.slot.recordingId !== event.recordingId) return
      match.slot.frameCount = event.frameCount
      match.slot.elapsedMs = event.elapsedMs
      match.slot.correlatedErrorCount = event.correlatedErrorCount
    })

    bridge.onRecordingStopped((event) => {
      const match = findSlotBySessionAndPhase(event.sessionId, ['recording'])
      if (!match) return
      if (event.clip && event.clip.frames.length > 0) {
        match.slot.phase = 'scrubbing'
        match.slot.pendingClip = event.clip
        match.slot.frameCount = event.clip.frames.length
        match.slot.elapsedMs = event.clip.durationMs
        match.slot.correlatedErrorCount = event.clip.correlatedEvents.length
        return
      }
      resetSlotState(match.slot)
      if (event.reason === 'max-duration') {
        toast.add({
          title: 'Recording stopped with no frames captured',
          color: 'warning',
          icon: 'i-lucide-video-off'
        })
      }
    })
  }

  function phaseFor(spaceId?: SlotKey): MicroRecordingPhase {
    return stateFor(spaceId).phase
  }

  function pendingClipFor(spaceId?: SlotKey): MicroRecordingClip | null {
    return stateFor(spaceId).pendingClip
  }

  async function startViewportRecording(
    targetSessionId: string,
    opts: { spaceId?: SlotKey; theme?: AnnotationOverlayTheme } = {}
  ): Promise<boolean> {
    subscribeEvents()
    return startRecordingInternal(targetSessionId, {
      spaceId: opts.spaceId,
      scope: 'viewport',
      theme: opts.theme
    })
  }

  async function startRegionSelect(
    targetSessionId: string,
    opts: { spaceId?: SlotKey; theme?: AnnotationOverlayTheme } = {}
  ): Promise<boolean> {
    subscribeEvents()
    const bridge = window.kleron?.preview
    if (!bridge?.startRecordingRegionSelect) {
      notifyError({
        title: "Couldn't start region selection",
        description: 'The Browser recording bridge is unavailable.'
      })
      return false
    }

    const slot = slotFor(opts.spaceId)
    const { fps: nextFps, maxSeconds: nextMaxSeconds } = readSettings()
    try {
      await exitCompetingModes(targetSessionId, opts.spaceId)
      const plainTheme = opts.theme ? toPlain(opts.theme) : undefined
      slot.phase = 'selecting-region'
      slot.sessionId = targetSessionId
      slot.scope = 'region'
      slot.fps = nextFps
      slot.maxSeconds = nextMaxSeconds
      slot.theme = plainTheme ?? null
      await bridge.startRecordingRegionSelect(targetSessionId, {
        ...(plainTheme ? { theme: plainTheme } : {})
      })
      return true
    } catch (error) {
      resetSlotState(slot)
      notifyError({ title: "Couldn't start region selection", error })
      return false
    }
  }

  async function cancelRegionSelect(spaceId?: SlotKey): Promise<void> {
    const slot = slotFor(spaceId)
    const targetSessionId = slot.sessionId
    resetSlotState(slot)
    if (!targetSessionId) return
    await window.kleron?.preview?.cancelRecordingRegionSelect(targetSessionId).catch(() => {
      // Session may already be closed or navigating.
    })
  }

  async function stopRecording(spaceId?: SlotKey): Promise<MicroRecordingClip | null> {
    const slot = slotFor(spaceId)
    const targetSessionId = slot.sessionId
    if (!targetSessionId || slot.phase !== 'recording') return null

    const bridge = window.kleron?.preview
    if (!bridge?.stopMicroRecording) {
      resetSlotState(slot)
      return null
    }

    try {
      const { clip } = await bridge.stopMicroRecording(targetSessionId)
      if (clip && clip.frames.length > 0) {
        slot.phase = 'scrubbing'
        slot.pendingClip = clip
        slot.frameCount = clip.frames.length
        slot.elapsedMs = clip.durationMs
        slot.correlatedErrorCount = clip.correlatedEvents.length
        return clip
      }
      resetSlotState(slot)
      toast.add({
        title: 'No frames captured',
        color: 'neutral',
        icon: 'i-lucide-video-off'
      })
      return null
    } catch (error) {
      resetSlotState(slot)
      notifyError({ title: "Couldn't stop micro-recording", error })
      return null
    }
  }

  async function cancelRecording(spaceId?: SlotKey): Promise<void> {
    const slot = slotFor(spaceId)
    const targetSessionId = slot.sessionId
    resetSlotState(slot)
    if (!targetSessionId) return
    await window.kleron?.preview?.cancelMicroRecording(targetSessionId).catch(() => {
      // Session may already be closed.
    })
  }

  async function commitPendingClip(
    payload: {
      keyframes: MicroRecordingKeyframeInput[]
      note: string
      contactSheet?: MicroRecordingContactSheetInput
    },
    spaceId?: SlotKey
  ): Promise<boolean> {
    const slot = slotFor(spaceId)
    const clip = slot.pendingClip
    if (!clip) return false
    const bridge = window.kleron?.preview
    if (!bridge?.commitMicroRecording) {
      notifyError({
        title: "Couldn't add recording to Review Tray",
        description: 'The Browser recording bridge is unavailable.'
      })
      return false
    }

    try {
      const plainSheet = payload.contactSheet ? toPlain(payload.contactSheet) : undefined
      const { item } = await bridge.commitMicroRecording(clip.sessionId, {
        recordingId: clip.recordingId,
        keyframes: toPlain(payload.keyframes),
        note: payload.note,
        ...(plainSheet ? { contactSheet: plainSheet } : {})
      })
      useBrowserReviewTrayStore().addItem({ ...item, index: 1 }, spaceId)
      resetSlotState(slot)
      return true
    } catch (error) {
      notifyError({ title: "Couldn't add recording to Review Tray", error })
      return false
    }
  }

  async function discardPendingClip(spaceId?: SlotKey): Promise<void> {
    const slot = slotFor(spaceId)
    const clip = slot.pendingClip
    resetSlotState(slot)
    if (!clip) return
    await window.kleron?.preview
      ?.discardMicroRecording(clip.sessionId, { recordingId: clip.recordingId })
      .catch((err) => {
        console.warn('[browserRecording] discard failed:', err)
      })
  }

  function dropSpace(spaceId: SlotKey): void {
    const slot = slots.peek(spaceId)
    if (!slot) {
      slots.drop(spaceId)
      return
    }
    const pending = slot.pendingClip
    const activeSessionId = slot.phase === 'recording' ? slot.sessionId : null
    const selectingSessionId = slot.phase === 'selecting-region' ? slot.sessionId : null
    slots.drop(spaceId)

    if (pending) {
      void window.kleron?.preview
        ?.discardMicroRecording(pending.sessionId, { recordingId: pending.recordingId })
        .catch(() => {
          // Best-effort cleanup on space close.
        })
    }
    if (activeSessionId) {
      void window.kleron?.preview?.cancelMicroRecording(activeSessionId).catch(() => {
        // Best-effort cleanup on space close.
      })
    }
    if (selectingSessionId) {
      void window.kleron?.preview?.cancelRecordingRegionSelect(selectingSessionId).catch(() => {
        // Best-effort cleanup on space close.
      })
    }
  }

  return {
    phase,
    sessionId,
    recordingId,
    scope,
    fps,
    maxSeconds,
    startedAt,
    cropRect,
    frameCount,
    elapsedMs,
    correlatedErrorCount,
    pendingClip,
    subscribeEvents,
    stateFor,
    phaseFor,
    pendingClipFor,
    startViewportRecording,
    startRegionSelect,
    cancelRegionSelect,
    stopRecording,
    cancelRecording,
    commitPendingClip,
    discardPendingClip,
    dropSpace
  }
})

useProjectLifecycle().onSpaceClose((spaceId) => {
  useBrowserRecordingStore().dropSpace(spaceId)
})
