/**
 * Hex Halftone Hub backdrop engine (Canvas 2D, zero WebGL contexts).
 *
 * Rasterizes Kleron's geometric logo mark once into a 256×308 signed distance
 * field and builds a pointy-top hexagonal lattice over the two `HubBackdrop`
 * placements. Colours are resolved dynamically from the active theme tokens.
 */

import { themeHex, type ResolvedTokens } from '@shared/theme'
import {
  KLERON_LOGO_CORE_MATRIX,
  KLERON_LOGO_CORE_PATH,
  KLERON_LOGO_OUTER_PATH,
  KLERON_LOGO_VIEWBOX
} from '../layout/logoPaths'

export interface HalftoneMark {
  cx: number
  cy: number
  w: number
  h: number
  angle: number
  role: 'primary' | 'secondary'
}

export interface HalftoneSite {
  sx: number
  sy: number
  u: number
  v: number
  inside: boolean
  isCore: boolean
  edgeDist: number
  extDist: number
  role: 'primary' | 'secondary'
  seed: number
  baseR: number
}

export interface HalftonePalette {
  primary: string
  primaryBright: string
  secondary: string
  secondaryBright: string
  isLight: boolean
}

export interface HalftonePointer {
  x: number
  y: number
  active: boolean
}

export interface LogoSample {
  inside: boolean
  core: boolean
  edgeDist: number
  extDist: number
}

export type LogoSampler = (nx: number, ny: number) => LogoSample

const HUB_ANGLE = (-17.5 * Math.PI) / 180
const LOGO_ASPECT = KLERON_LOGO_VIEWBOX.width / KLERON_LOGO_VIEWBOX.height
const FIELD_W = 256
const FIELD_H = 308
const FIELD_PAD = 12
const HEX_COLS = 34
const MAX_EXT_DIST = 9.0
const VIEWPORT_MARGIN = 24
const POINTER_RADIUS = 165

// Precomputed unit vertex offsets for a pointy-top hexagon.
const HEX_VERTS: readonly (readonly [number, number])[] = Array.from({ length: 6 }, (_, k) => {
  const a = Math.PI / 6 + (k * Math.PI) / 3
  return [Math.cos(a), Math.sin(a)] as const
})

let cachedSampler: LogoSampler | null | undefined

/** Resolve active theme tokens into hex strings for Canvas 2D drawing. */
export function resolveHalftonePalette(tokens: ResolvedTokens, isLight: boolean): HalftonePalette {
  const hex = themeHex(tokens)
  return {
    primary: hex.token('accent.primary'),
    primaryBright: hex.step('primary', isLight ? 500 : 200),
    secondary: hex.token('accent.secondary'),
    secondaryBright: hex.step('secondary', isLight ? 500 : 200),
    isLight
  }
}

/** Exact framing matching the two static `HubBackdrop.vue` logo placements. */
export function computeHubMarks(width: number, height: number): [HalftoneMark, HalftoneMark] {
  const hTL = height * 0.72
  const wTL = hTL * LOGO_ASPECT
  const hBR = height * 0.92
  const wBR = hBR * LOGO_ASPECT
  return [
    {
      cx: -0.08 * width + wTL * 0.5,
      cy: -0.18 * height + hTL * 0.5,
      w: wTL,
      h: hTL,
      angle: HUB_ANGLE,
      role: 'secondary'
    },
    {
      cx: 1.08 * width - wBR * 0.5,
      cy: 1.18 * height - hBR * 0.5,
      w: wBR,
      h: hBR,
      angle: HUB_ANGLE,
      role: 'primary'
    }
  ]
}

function chamfer(dist: Float32Array, width: number, height: number): void {
  const D1 = 1.0
  const D2 = Math.SQRT2
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const i = row + x
      let d = dist[i]
      if (d === 0) continue
      if (x > 0) d = Math.min(d, dist[i - 1] + D1)
      if (y > 0) {
        d = Math.min(d, dist[i - width] + D1)
        if (x > 0) d = Math.min(d, dist[i - width - 1] + D2)
        if (x < width - 1) d = Math.min(d, dist[i - width + 1] + D2)
      }
      dist[i] = d
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width
    for (let x = width - 1; x >= 0; x--) {
      const i = row + x
      let d = dist[i]
      if (d === 0) continue
      if (x < width - 1) d = Math.min(d, dist[i + 1] + D1)
      if (y < height - 1) {
        d = Math.min(d, dist[i + width] + D1)
        if (x < width - 1) d = Math.min(d, dist[i + width + 1] + D2)
        if (x > 0) d = Math.min(d, dist[i + width - 1] + D2)
      }
      dist[i] = d
    }
  }
}

/**
 * Lazy-cached singleton sampler backed by a 256×308 offscreen raster and
 * 2-pass Chamfer distance transform. Returns `null` when Canvas/Path2D is
 * unavailable (e.g. headless DOM tests).
 */
export function getLogoSampler(): LogoSampler | null {
  if (cachedSampler !== undefined) return cachedSampler
  if (typeof document === 'undefined' || typeof Path2D === 'undefined') {
    cachedSampler = null
    return null
  }

  const canvas = document.createElement('canvas')
  canvas.width = FIELD_W
  canvas.height = FIELD_H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    cachedSampler = null
    return null
  }

  const scale = Math.min(
    (FIELD_W - FIELD_PAD * 2) / KLERON_LOGO_VIEWBOX.width,
    (FIELD_H - FIELD_PAD * 2) / KLERON_LOGO_VIEWBOX.height
  )
  const offX = (FIELD_W - KLERON_LOGO_VIEWBOX.width * scale) * 0.5
  const offY = (FIELD_H - KLERON_LOGO_VIEWBOX.height * scale) * 0.5

  const outerPath = new Path2D(KLERON_LOGO_OUTER_PATH)
  const corePath = new Path2D(KLERON_LOGO_CORE_PATH)

  ctx.clearRect(0, 0, FIELD_W, FIELD_H)
  ctx.save()
  ctx.translate(offX, offY)
  ctx.scale(scale, scale)
  ctx.translate(-KLERON_LOGO_VIEWBOX.x, -KLERON_LOGO_VIEWBOX.y)
  // raw-colour-ok: offscreen R channel mask encoding for SDF sampling, never displayed
  ctx.fillStyle = 'rgb(255,0,0)'
  ctx.fill(outerPath)
  ctx.transform(
    KLERON_LOGO_CORE_MATRIX[0],
    KLERON_LOGO_CORE_MATRIX[1],
    KLERON_LOGO_CORE_MATRIX[2],
    KLERON_LOGO_CORE_MATRIX[3],
    KLERON_LOGO_CORE_MATRIX[4],
    KLERON_LOGO_CORE_MATRIX[5]
  )
  // raw-colour-ok: offscreen G channel mask encoding for SDF sampling, never displayed
  ctx.fillStyle = 'rgb(0,255,0)'
  ctx.fill(corePath)
  ctx.restore()

  const img = ctx.getImageData(0, 0, FIELD_W, FIELD_H).data
  const count = FIELD_W * FIELD_H
  const inside = new Uint8Array(count)
  const coreMask = new Uint8Array(count)
  const inf = 1e6
  const dIn = new Float32Array(count)
  const dOut = new Float32Array(count)

  for (let i = 0; i < count; i++) {
    const p = i * 4
    const isOuter = img[p] > 110
    const isCore = img[p + 1] > 110
    const isIn = isOuter || isCore
    inside[i] = isIn ? 1 : 0
    coreMask[i] = isCore ? 1 : 0
    dIn[i] = isIn ? inf : 0
    dOut[i] = isIn ? 0 : inf
  }

  chamfer(dIn, FIELD_W, FIELD_H)
  chamfer(dOut, FIELD_W, FIELD_H)

  let maxIn = 1
  for (let i = 0; i < count; i++) {
    if (dIn[i] > maxIn && dIn[i] < inf * 0.5) maxIn = dIn[i]
  }

  const scaledW = KLERON_LOGO_VIEWBOX.width * scale
  const scaledH = KLERON_LOGO_VIEWBOX.height * scale

  cachedSampler = (nx: number, ny: number): LogoSample => {
    const ix = Math.round((nx + 0.5) * scaledW + offX)
    const iy = Math.round((ny + 0.5) * scaledH + offY)
    if (ix < 0 || ix >= FIELD_W || iy < 0 || iy >= FIELD_H) {
      return { inside: false, core: false, edgeDist: 0, extDist: 99 }
    }
    const i = iy * FIELD_W + ix
    const isIn = inside[i] === 1
    return {
      inside: isIn,
      core: coreMask[i] === 1,
      edgeDist: isIn ? Math.min(1, dIn[i] / maxIn) : 0,
      extDist: dOut[i]
    }
  }
  return cachedSampler
}

/** Build the visible pointy-top hex lattice sites across both Hub marks. */
export function buildHexSites(width: number, height: number, sampler: LogoSampler): HalftoneSite[] {
  const marks = computeHubMarks(width, height)
  const dx = 1.18 / HEX_COLS
  const dy = (dx * Math.sqrt(3)) / 2
  const sites: HalftoneSite[] = []

  for (let mi = 0; mi < marks.length; mi++) {
    const m = marks[mi]
    const cos = Math.cos(m.angle)
    const sin = Math.sin(m.angle)
    const baseR = Math.max(1.8, m.w * dx * 0.42)
    let row = 0

    for (let v = -0.62; v <= 0.62; v += dy, row++) {
      const xOffset = (row & 1) === 1 ? dx * 0.5 : 0
      for (let u = -0.6 + xOffset; u <= 0.6; u += dx) {
        const sample = sampler(u, v)
        if (!sample.inside && sample.extDist > MAX_EXT_DIST) continue

        const lx = u * m.w
        const ly = v * m.h
        const sx = m.cx + lx * cos - ly * sin
        const sy = m.cy + lx * sin + ly * cos

        if (
          sx < -VIEWPORT_MARGIN ||
          sx > width + VIEWPORT_MARGIN ||
          sy < -VIEWPORT_MARGIN ||
          sy > height + VIEWPORT_MARGIN
        ) {
          continue
        }

        const raw = Math.sin(u * 127.1 + v * 311.7 + mi * 19.3) * 43758.5453
        const seed = raw - Math.floor(raw)
        sites.push({
          sx,
          sy,
          u,
          v,
          inside: sample.inside,
          isCore: sample.core,
          edgeDist: sample.edgeDist,
          extDist: sample.extDist,
          role: m.role,
          seed,
          baseR
        })
      }
    }
  }

  return sites
}

/** Render a single frame of the Hex Halftone backdrop onto a Canvas 2D context. */
export function renderHalftoneFrame(
  ctx: CanvasRenderingContext2D,
  sites: readonly HalftoneSite[],
  width: number,
  height: number,
  dpr: number,
  time: number,
  palette: HalftonePalette,
  pointer: HalftonePointer
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.globalCompositeOperation = palette.isLight ? 'source-over' : 'lighter'

  const visibility = palette.isLight ? 0.14 : 0.17
  const shimmer = 0.65
  const disperse = 0.12
  const sheenCenter = ((time * 0.24) % 2.6) - 1.3

  for (let i = 0; i < sites.length; i++) {
    const s = sites[i]
    const radFromCore = Math.hypot(s.u, s.v + 0.02)

    const breath = 0.5 + 0.5 * Math.sin(radFromCore * 10.5 - time * 1.45)
    const diag = s.u * 0.85 + s.v * 0.55
    const sheen = Math.exp(-Math.pow((diag - sheenCenter) * 4.6, 2))
    const twinkle = 0.5 + 0.5 * Math.sin(time * (1.8 + s.seed * 3.0) + s.seed * 28.0)

    const dissolveWave = Math.sin(radFromCore * 13.5 - time * 2.1) * 0.5 + 0.5
    const ringFactor = s.inside
      ? Math.max(0.08, 1.0 - disperse * 0.6 * (1.0 - s.edgeDist) * (0.45 + 0.65 * dissolveWave))
      : Math.max(0, Math.exp(-s.extDist / (2.8 + disperse * 4.0)) * (0.28 + disperse * 0.45))

    let pointerBoost = 0
    let shiftX = 0
    let shiftY = 0
    if (pointer.active) {
      const dx = s.sx - pointer.x
      const dy = s.sy - pointer.y
      const d = Math.hypot(dx, dy)
      if (d < POINTER_RADIUS && d > 0.1) {
        const f = 1 - d / POINTER_RADIUS
        pointerBoost = Math.sin(f * Math.PI) * 0.72 + f * 0.3
        const push = f * f * 6
        shiftX = (dx / d) * push
        shiftY = (dy / d) * push
      }
    }

    const rScale =
      (s.inside ? 0.46 + 0.52 * s.edgeDist : 0.34) *
      (0.82 + 0.22 * breath + sheen * 0.34 * shimmer + pointerBoost * 0.38) *
      ringFactor

    const r = s.baseR * Math.min(1.18, rScale)
    if (r < 0.45) continue

    const alphaBase = (s.inside ? 0.42 + 0.44 * s.edgeDist : 0.3) * ringFactor
    const alpha = Math.min(
      1,
      alphaBase *
        visibility *
        (0.76 + twinkle * 0.32 * shimmer + sheen * 0.65 * shimmer + pointerBoost * 0.48)
    )
    if (alpha < 0.008) continue

    const isBright = sheen > 0.56 || (s.isCore && breath > 0.68) || pointerBoost > 0.6
    ctx.fillStyle =
      s.role === 'secondary'
        ? isBright
          ? palette.secondaryBright
          : palette.secondary
        : isBright
          ? palette.primaryBright
          : palette.primary
    ctx.globalAlpha = alpha

    const cx = s.sx + shiftX
    const cy = s.sy + shiftY
    ctx.beginPath()
    for (let k = 0; k < 6; k++) {
      const px = cx + HEX_VERTS[k][0] * r
      const py = cy + HEX_VERTS[k][1] * r
      if (k === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    }
    ctx.closePath()
    ctx.fill()
  }

  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
}
