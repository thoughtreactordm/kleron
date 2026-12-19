import { describe, expect, it } from 'vitest'
import {
  clampMicroRecordingFps,
  clampMicroRecordingMaxSeconds,
  computeContactSheetLayout,
  computeDipCropRect,
  findNearestFrameIndex,
  normalizePinnedKeyframes,
  sampleRecordingRange,
  selectRecordingKeyframes
} from '../recording'

describe('micro-recording pure helpers', () => {
  it('clamps fps strictly to 10 or 15 Hz', () => {
    expect(clampMicroRecordingFps(15)).toBe(15)
    expect(clampMicroRecordingFps('15')).toBe(15)
    expect(clampMicroRecordingFps(10)).toBe(10)
    expect(clampMicroRecordingFps(30)).toBe(10)
    expect(clampMicroRecordingFps(undefined)).toBe(10)
    expect(clampMicroRecordingFps('invalid')).toBe(10)
  })

  it('clamps max seconds to integer [3, 15] with default 10', () => {
    expect(clampMicroRecordingMaxSeconds(undefined)).toBe(10)
    expect(clampMicroRecordingMaxSeconds(Number.NaN)).toBe(10)
    expect(clampMicroRecordingMaxSeconds(1)).toBe(3)
    expect(clampMicroRecordingMaxSeconds(7.6)).toBe(8)
    expect(clampMicroRecordingMaxSeconds(25)).toBe(15)
  })

  it('auto-samples Start / Middle / End when no keyframes are pinned', () => {
    expect(selectRecordingKeyframes(0, [])).toEqual([])
    expect(selectRecordingKeyframes(1, [])).toEqual([{ frameIndex: 0, caption: 'Captured frame' }])
    expect(selectRecordingKeyframes(2, [])).toEqual([
      { frameIndex: 0, caption: 'Start' },
      { frameIndex: 1, caption: 'End' }
    ])
    expect(selectRecordingKeyframes(3, [])).toEqual([
      { frameIndex: 0, caption: 'Start' },
      { frameIndex: 1, caption: 'Middle' },
      { frameIndex: 2, caption: 'End' }
    ])
    expect(selectRecordingKeyframes(25, [])).toEqual([
      { frameIndex: 0, caption: 'Start' },
      { frameIndex: 12, caption: 'Middle' },
      { frameIndex: 24, caption: 'End' }
    ])
  })

  it('deduplicates, sorts, filters out-of-range pins, and defaults empty captions', () => {
    const result = selectRecordingKeyframes(10, [
      { frameIndex: 7, caption: 'First note' },
      { frameIndex: 2, caption: '   ' },
      { frameIndex: 7, caption: 'Updated note' },
      { frameIndex: -1, caption: 'Too low' },
      { frameIndex: 10, caption: 'Too high' },
      { frameIndex: 3.5, caption: 'Fractional' }
    ])

    expect(result).toEqual([
      { frameIndex: 2, caption: 'Keyframe #3' },
      { frameIndex: 7, caption: 'Updated note' }
    ])
  })

  it('maps CSS crop rects into clamped integer DIP bounds', () => {
    expect(
      computeDipCropRect(
        { x: 100, y: 50, w: 200, h: 100 },
        { width: 1000, height: 500 },
        { width: 1000, height: 500 }
      )
    ).toEqual({ x: 100, y: 50, width: 200, height: 100 })

    // 1.25x zoom / scaled view
    expect(
      computeDipCropRect(
        { x: 100, y: 40, w: 200, h: 120 },
        { width: 800, height: 600 },
        { width: 1000, height: 750 }
      )
    ).toEqual({ x: 125, y: 50, width: 250, height: 150 })

    // Emulated viewport shrunk to fit view
    expect(
      computeDipCropRect(
        { x: 200, y: 100, w: 400, h: 200 },
        { width: 1200, height: 800 },
        { width: 600, height: 400 }
      )
    ).toEqual({ x: 100, y: 50, width: 200, height: 100 })

    // Clamps out-of-bounds edges
    expect(
      computeDipCropRect(
        { x: -20, y: 480, w: 2000, h: 100 },
        { width: 1000, height: 500 },
        { width: 1000, height: 500 }
      )
    ).toEqual({ x: 0, y: 480, width: 1000, height: 20 })

    // Invalid dimensions return null
    expect(
      computeDipCropRect(
        { x: 0, y: 0, w: 0, h: 50 },
        { width: 1000, height: 500 },
        { width: 1000, height: 500 }
      )
    ).toBeNull()
    expect(
      computeDipCropRect(
        { x: 10, y: 10, w: 100, h: 100 },
        { width: 0, height: 500 },
        { width: 1000, height: 500 }
      )
    ).toBeNull()
  })

  it('finds nearest frame index for correlated timeline timestamps', () => {
    const frames = [
      { timestampMs: 0 },
      { timestampMs: 100 },
      { timestampMs: 220 },
      { timestampMs: 350 }
    ]
    expect(findNearestFrameIndex([], 120)).toBe(0)
    expect(findNearestFrameIndex(frames, -50)).toBe(0)
    expect(findNearestFrameIndex(frames, 100)).toBe(1)
    expect(findNearestFrameIndex(frames, 175)).toBe(2)
    expect(findNearestFrameIndex(frames, 900)).toBe(3)
  })

  it('normalizes pinned keyframes without falling back to auto-sampling', () => {
    expect(normalizePinnedKeyframes(10, [])).toEqual([])
    expect(
      normalizePinnedKeyframes(10, [
        { frameIndex: 99, caption: 'Out of bounds' },
        { frameIndex: 4, caption: '  ' },
        { frameIndex: 1, caption: 'Peak' }
      ])
    ).toEqual([
      { frameIndex: 1, caption: 'Peak' },
      { frameIndex: 4, caption: 'Keyframe #5' }
    ])
  })

  it('samples trimmed frame ranges evenly and handles small or reversed bounds', () => {
    expect(sampleRecordingRange(0, 0, 0, 6)).toEqual([])
    expect(sampleRecordingRange(10, 0, 9, 0)).toEqual([])
    expect(sampleRecordingRange(5, 0, 4, 9)).toEqual([0, 1, 2, 3, 4])
    expect(sampleRecordingRange(20, 4, 12, 1)).toEqual([4])
    expect(sampleRecordingRange(20, 12, 4, 5)).toEqual([4, 6, 8, 10, 12])
    expect(sampleRecordingRange(30, 0, 29, 6)).toEqual([0, 6, 12, 17, 23, 29])
  })

  it('computes contact sheet layouts preserving aspect ratio within canvas limits', () => {
    const landscape9 = computeContactSheetLayout({
      tileCount: 9,
      frameWidth: 1280,
      frameHeight: 720
    })
    expect(landscape9.cols).toBe(3)
    expect(landscape9.rows).toBe(3)
    expect(landscape9.canvasWidth).toBeLessThanOrEqual(1600)
    expect(landscape9.canvasHeight).toBeLessThanOrEqual(1600)
    expect(Math.abs(landscape9.cellWidth / landscape9.cellHeight - 16 / 9)).toBeLessThan(0.02)

    const landscape16 = computeContactSheetLayout({
      tileCount: 16,
      frameWidth: 1280,
      frameHeight: 720
    })
    expect(landscape16.cols).toBe(4)
    expect(landscape16.rows).toBe(4)

    const portrait6 = computeContactSheetLayout({
      tileCount: 6,
      frameWidth: 390,
      frameHeight: 844
    })
    expect(portrait6.cols).toBe(4)
    expect(portrait6.rows).toBe(2)
    expect(portrait6.canvasWidth).toBeLessThanOrEqual(1600)
    expect(portrait6.canvasHeight).toBeLessThanOrEqual(1600)
  })
})
