// =============================================================================
// Browser Micro-Recording Contact Sheet Renderer
// =============================================================================
// Stitches sampled frames from a micro-recording into a single timestamped JPEG
// storyboard grid on an offscreen HTML5 canvas so any vision model can inspect
// full motion inside one image attachment without hitting `maxPinned`.
// Uses only `AnnotationOverlayTheme` tokens — zero hardcoded palette colours.
// =============================================================================

import type { AnnotationOverlayTheme } from '@shared/preview/annotations'
import { computeContactSheetLayout, type MicroRecordingFrameMeta } from '@shared/preview/recording'

const SHEET_JPEG_QUALITY = 0.84
const THUMB_MAX_WIDTH = 240
const THUMB_JPEG_QUALITY = 0.68

export interface RenderContactSheetOptions {
  frames: readonly MicroRecordingFrameMeta[]
  frameDataUris: ReadonlyMap<number, string>
  pinnedFrameSet: ReadonlySet<number>
  errorFrameSet: ReadonlySet<number>
  headerLabel: string
  theme: AnnotationOverlayTheme
}

export interface RenderedContactSheet {
  dataUri: string
  thumbDataUri: string
  width: number
  height: number
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: {
    bg: string
    fg: string
    font: string
    alpha?: number
    alignRight?: boolean
    alignBottom?: boolean
  }
): void {
  ctx.save()
  ctx.font = opts.font
  const metrics = ctx.measureText(text)
  const padX = 5
  const pillH = 16
  const pillW = Math.ceil(metrics.width) + padX * 2
  const drawX = opts.alignRight ? x - pillW : x
  const drawY = opts.alignBottom ? y - pillH : y

  ctx.globalAlpha = opts.alpha ?? 1
  ctx.fillStyle = opts.bg
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(drawX, drawY, pillW, pillH, 3)
  } else {
    ctx.rect(drawX, drawY, pillW, pillH)
  }
  ctx.fill()

  ctx.globalAlpha = 1
  ctx.fillStyle = opts.fg
  ctx.textBaseline = 'middle'
  ctx.fillText(text, drawX + padX, drawY + pillH / 2 + 0.5)
  ctx.restore()
}

export async function renderRecordingContactSheet(
  opts: RenderContactSheetOptions
): Promise<RenderedContactSheet> {
  if (opts.frames.length === 0) {
    throw new Error('Cannot render a contact sheet with no frames.')
  }

  const first = opts.frames[0]
  const layout = computeContactSheetLayout({
    tileCount: opts.frames.length,
    frameWidth: first.width,
    frameHeight: first.height
  })

  const canvas = document.createElement('canvas')
  canvas.width = layout.canvasWidth
  canvas.height = layout.canvasHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable for contact sheet export.')
  }

  const { theme } = opts
  const errorColor = theme.errorHex ?? theme.textHex
  const onErrorColor = theme.onErrorHex ?? theme.onTextHex

  // Background
  ctx.fillStyle = theme.surfaceHex
  ctx.fillRect(0, 0, layout.canvasWidth, layout.canvasHeight)

  // Header strip
  ctx.fillStyle = theme.surfaceElevatedHex
  ctx.fillRect(0, 0, layout.canvasWidth, layout.headerHeight)
  ctx.strokeStyle = theme.borderHex
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, layout.headerHeight - 0.5)
  ctx.lineTo(layout.canvasWidth, layout.headerHeight - 0.5)
  ctx.stroke()

  ctx.fillStyle = theme.textBaseHex
  ctx.font = `600 13px ${theme.fontSans}`
  ctx.textBaseline = 'middle'
  ctx.fillText(opts.headerLabel, layout.padding, layout.headerHeight / 2)

  // Decode all sampled frame images in parallel.
  const images = await Promise.all(
    opts.frames.map((frame) => {
      const src = opts.frameDataUris.get(frame.frameIndex) ?? frame.thumbDataUri
      return loadImage(src)
    })
  )

  const monoFont = `600 10px ${theme.fontMono}`

  opts.frames.forEach((frame, idx) => {
    const col = idx % layout.cols
    const row = Math.floor(idx / layout.cols)
    const x = layout.padding + col * (layout.cellWidth + layout.gap)
    const y = layout.headerHeight + layout.padding + row * (layout.cellHeight + layout.gap)

    const img = images[idx]
    ctx.fillStyle = theme.surfaceElevatedHex
    ctx.fillRect(x, y, layout.cellWidth, layout.cellHeight)
    if (img) {
      ctx.drawImage(img, x, y, layout.cellWidth, layout.cellHeight)
    }

    const isError = opts.errorFrameSet.has(frame.frameIndex)
    const isPinned = opts.pinnedFrameSet.has(frame.frameIndex)

    ctx.strokeStyle = isError ? errorColor : isPinned ? theme.primaryStrongHex : theme.borderHex
    ctx.lineWidth = isError || isPinned ? 2 : 1.5
    ctx.strokeRect(x + 0.75, y + 0.75, layout.cellWidth - 1.5, layout.cellHeight - 1.5)

    // Top-left frame index + relative timestamp pill
    drawPill(ctx, `#${frame.frameIndex + 1} · +${frame.timestampMs}ms`, x + 5, y + 5, {
      bg: theme.surfaceElevatedHex,
      fg: theme.textBaseHex,
      font: monoFont,
      alpha: 0.88
    })

    // Top-right PIN badge
    if (isPinned && layout.cellWidth >= 140) {
      drawPill(ctx, 'PIN', x + layout.cellWidth - 5, y + 5, {
        bg: theme.primaryHex,
        fg: theme.onPrimaryHex,
        font: monoFont,
        alignRight: true
      })
    }

    // Bottom-right ERR badge
    if (isError && layout.cellWidth >= 120) {
      drawPill(ctx, 'ERR', x + layout.cellWidth - 5, y + layout.cellHeight - 5, {
        bg: errorColor,
        fg: onErrorColor,
        font: monoFont,
        alignRight: true,
        alignBottom: true
      })
    }
  })

  const dataUri = canvas.toDataURL('image/jpeg', SHEET_JPEG_QUALITY)

  // Compact thumbnail for the Review Tray card
  const thumbScale = Math.min(1, THUMB_MAX_WIDTH / layout.canvasWidth)
  const thumbCanvas = document.createElement('canvas')
  thumbCanvas.width = Math.max(1, Math.round(layout.canvasWidth * thumbScale))
  thumbCanvas.height = Math.max(1, Math.round(layout.canvasHeight * thumbScale))
  const tctx = thumbCanvas.getContext('2d')
  let thumbDataUri = dataUri
  if (tctx) {
    tctx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height)
    thumbDataUri = thumbCanvas.toDataURL('image/jpeg', THUMB_JPEG_QUALITY)
  }

  return {
    dataUri,
    thumbDataUri,
    width: layout.canvasWidth,
    height: layout.canvasHeight
  }
}
