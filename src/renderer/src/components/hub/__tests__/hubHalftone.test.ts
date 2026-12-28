import { describe, expect, it, vi } from 'vitest'
import { selectTheme } from '@shared/theme'
import {
  buildHexSites,
  computeHubMarks,
  renderHalftoneFrame,
  resolveHalftonePalette,
  type HalftoneSite,
  type LogoSampler
} from '../hubHalftone'

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i

describe('hubHalftone', () => {
  it('computes both Hub mark placements at -17.5deg with matching aspect ratio', () => {
    const [topLeft, bottomRight] = computeHubMarks(1280, 800)
    const expectedAngle = (-17.5 * Math.PI) / 180
    const expectedAspect = 491 / 589.98

    expect(topLeft.role).toBe('secondary')
    expect(bottomRight.role).toBe('primary')
    expect(topLeft.angle).toBeCloseTo(expectedAngle, 6)
    expect(bottomRight.angle).toBeCloseTo(expectedAngle, 6)
    expect(topLeft.h).toBeCloseTo(800 * 0.72, 4)
    expect(bottomRight.h).toBeCloseTo(800 * 0.92, 4)
    expect(topLeft.w / topLeft.h).toBeCloseTo(expectedAspect, 4)
    expect(bottomRight.w / bottomRight.h).toBeCloseTo(expectedAspect, 4)
    expect(topLeft.cx).toBeLessThan(bottomRight.cx)
    expect(topLeft.cy).toBeLessThan(bottomRight.cy)
  })

  it('builds inside and halo hex sites and culls points outside the viewport margin', () => {
    const mockSampler: LogoSampler = (nx, ny) => {
      const d = Math.hypot(nx, ny)
      if (d <= 0.35) return { inside: true, core: d <= 0.1, edgeDist: 1 - d / 0.35, extDist: 0 }
      if (d <= 0.48) return { inside: false, core: false, edgeDist: 0, extDist: (d - 0.35) * 50 }
      return { inside: false, core: false, edgeDist: 0, extDist: 40 }
    }

    const width = 1280
    const height = 800
    const sites = buildHexSites(width, height, mockSampler)

    expect(sites.length).toBeGreaterThan(50)
    expect(sites.some((s) => s.inside)).toBe(true)
    expect(sites.some((s) => !s.inside)).toBe(true)
    expect(sites.some((s) => s.role === 'secondary')).toBe(true)
    expect(sites.some((s) => s.role === 'primary')).toBe(true)

    for (const s of sites) {
      expect(s.sx).toBeGreaterThanOrEqual(-24)
      expect(s.sx).toBeLessThanOrEqual(width + 24)
      expect(s.sy).toBeGreaterThanOrEqual(-24)
      expect(s.sy).toBeLessThanOrEqual(height + 24)
      expect(s.seed).toBeGreaterThanOrEqual(0)
      expect(s.seed).toBeLessThan(1)
    }
  })

  it('resolves valid hex palette colors from theme tokens for dark and light modes', () => {
    const dark = selectTheme({ themeId: 'kleron', mode: 'dark' })
    const light = selectTheme({ themeId: 'kleron', mode: 'light' })

    const darkPal = resolveHalftonePalette(dark.resolved.tokens, false)
    const lightPal = resolveHalftonePalette(light.resolved.tokens, true)

    expect(darkPal.isLight).toBe(false)
    expect(lightPal.isLight).toBe(true)
    for (const c of [
      darkPal.primary,
      darkPal.primaryBright,
      darkPal.secondary,
      darkPal.secondaryBright,
      lightPal.primary,
      lightPal.primaryBright,
      lightPal.secondary,
      lightPal.secondaryBright
    ]) {
      expect(c).toMatch(HEX_COLOR_RE)
    }
    expect(darkPal.primary).not.toBe(lightPal.primary)
  })

  it('renders hex paths with mode-appropriate compositing and resets canvas state', () => {
    const ops: {
      blendModes: string[]
      fillCalls: number
      moveCalls: number
      lineCalls: number
    } = {
      blendModes: [],
      fillCalls: 0,
      moveCalls: 0,
      lineCalls: 0
    }

    let currentBlend = 'source-over'
    const ctx = {
      globalAlpha: 1,
      fillStyle: '',
      get globalCompositeOperation() {
        return currentBlend
      },
      set globalCompositeOperation(v: string) {
        currentBlend = v
        ops.blendModes.push(v)
      },
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(() => {
        ops.moveCalls++
      }),
      lineTo: vi.fn(() => {
        ops.lineCalls++
      }),
      closePath: vi.fn(),
      fill: vi.fn(() => {
        ops.fillCalls++
      })
    } as unknown as CanvasRenderingContext2D

    const sampleSites: HalftoneSite[] = [
      {
        sx: 120,
        sy: 140,
        u: 0,
        v: 0,
        inside: true,
        isCore: true,
        edgeDist: 0.9,
        extDist: 0,
        role: 'secondary',
        seed: 0.3,
        baseR: 6
      },
      {
        sx: 960,
        sy: 620,
        u: 0.1,
        v: -0.1,
        inside: true,
        isCore: false,
        edgeDist: 0.7,
        extDist: 0,
        role: 'primary',
        seed: 0.6,
        baseR: 7
      }
    ]

    const darkPal = resolveHalftonePalette(
      selectTheme({ themeId: 'kleron', mode: 'dark' }).resolved.tokens,
      false
    )
    renderHalftoneFrame(ctx, sampleSites, 1280, 800, 1, 1.5, darkPal, {
      x: 125,
      y: 145,
      active: true
    })

    expect(ops.blendModes[0]).toBe('lighter')
    expect(ctx.globalCompositeOperation).toBe('source-over')
    expect(ctx.globalAlpha).toBe(1)
    expect(ops.fillCalls).toBe(2)
    expect(ops.moveCalls).toBe(2)
    expect(ops.lineCalls).toBe(10)

    ops.blendModes.length = 0
    const lightPal = resolveHalftonePalette(
      selectTheme({ themeId: 'kleron', mode: 'light' }).resolved.tokens,
      true
    )
    renderHalftoneFrame(ctx, sampleSites, 1280, 800, 1, 1.5, lightPal, {
      x: 0,
      y: 0,
      active: false
    })

    expect(ops.blendModes[0]).toBe('source-over')
    expect(ctx.globalCompositeOperation).toBe('source-over')
    expect(ctx.globalAlpha).toBe(1)
  })
})
