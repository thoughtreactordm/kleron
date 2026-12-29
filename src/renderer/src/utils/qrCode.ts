import encodeQR from 'qr'

/** Clear modules around the code. Scanners look for the edge of it. */
const MARGIN = 2

export function qrModules(text: string): boolean[][] {
  return encodeQR(text, 'raw', { ecc: 'medium', border: MARGIN })
}

export function drawQrCode(
  canvas: HTMLCanvasElement,
  text: string,
  opts: { size: number; ink: string }
): void {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('this window has no 2D canvas')
  const modules = qrModules(text)
  canvas.width = canvas.height = opts.size
  context.fillStyle = opts.ink
  // Whole pixels only: a module that starts between two leaves a faint seam.
  const edge = (i: number): number => Math.round((i * opts.size) / modules.length)
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) context.fillRect(edge(x), edge(y), edge(x + 1) - edge(x), edge(y + 1) - edge(y))
    })
  )
}
