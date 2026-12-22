import QRCode from 'qrcode'
import { isLightColorMode } from '@renderer/codemirror/theme/selection'

/**
 * Draw `text` as a QR code on `canvas`, inked for the current colour mode so it
 * reads on the panel behind it. Shared by every QR Kleron shows a phone.
 */
export async function drawQrCode(
  canvas: HTMLCanvasElement,
  text: string,
  width = 240
): Promise<void> {
  // raw-colour-ok: pure black/white ink on a clear ground keeps the QR scannable.
  const ink = isLightColorMode() ? '#000000FF' : '#ffffffFF'
  await QRCode.toCanvas(canvas, text, {
    width,
    margin: 2,
    color: { dark: ink, light: '#00000000' } // raw-colour-ok: transparent ground
  })
}
