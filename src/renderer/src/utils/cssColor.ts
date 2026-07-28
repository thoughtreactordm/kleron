/**
 * CSS color utilities.
 *
 * Tailwind CSS v4 stores palette colors as oklch strings. A 1x1 canvas
 * converts any CSS color (oklch, lab, srgb, rgb, hex) to sRGB bytes,
 * giving us reliable hex values for the editor, xterm, and Electron APIs.
 */

import twColors from 'tailwindcss/colors'

let _canvas: HTMLCanvasElement | null = null
let _ctx: CanvasRenderingContext2D | null = null

function ctx(): CanvasRenderingContext2D {
  if (!_ctx) {
    _canvas = document.createElement('canvas')
    _canvas.width = 1
    _canvas.height = 1
    _ctx = _canvas.getContext('2d', { willReadFrequently: true })!
  }
  return _ctx
}

function cssColorToSrgb(cssColor: string): [number, number, number] {
  const c = ctx()
  c.clearRect(0, 0, 1, 1)
  c.fillStyle = cssColor
  c.fillRect(0, 0, 1, 1)
  const [r, g, b] = c.getImageData(0, 0, 1, 1).data
  return [r, g, b]
}

function byteHex(n: number): string {
  return n.toString(16).padStart(2, '0')
}

export type Shade = 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950

/**
 * Look up a Tailwind palette color and return it as #rrggbb hex.
 * Reads directly from `tailwindcss/colors` (no CSS var resolution needed).
 */
export function twHex(name: string, shade: Shade): string {
  const palette = (twColors as Record<string, Record<number, string>>)[name]
  if (!palette?.[shade]) return '#000000'
  const [r, g, b] = cssColorToSrgb(palette[shade])
  return `#${byteHex(r)}${byteHex(g)}${byteHex(b)}`
}

/** Same as twHex but appends an alpha byte → #rrggbbaa. */
export function twHexAlpha(name: string, shade: Shade, alpha: number): string {
  return `${twHex(name, shade)}${byteHex(Math.round(alpha * 255))}`
}

/** Same as twHex but returns an rgba() string (for xterm). */
export function twRgba(name: string, shade: Shade, alpha: number): string {
  const palette = (twColors as Record<string, Record<number, string>>)[name]
  if (!palette?.[shade]) return `rgba(0,0,0,${alpha})`
  const [r, g, b] = cssColorToSrgb(palette[shade])
  return `rgba(${r},${g},${b},${alpha})`
}
