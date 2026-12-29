import decodeQR from 'qr/decode.js'
import { describe, expect, it } from 'vitest'
import { drawQrCode, qrModules } from '../qrCode'

const URL = 'https://claude.ai/code/session_01ABCdefGHIjklMNOpqrSTU'

function photograph(
  text: string,
  size: number,
  ink: number,
  ground: number
): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(size * size * 4).fill(ground)
  const context = {
    fillRect(x: number, y: number, w: number, h: number) {
      for (let row = y; row < y + h; row++) {
        data.fill(ink, (row * size + x) * 4, (row * size + x + w) * 4)
      }
    }
  }
  const canvas = { width: 0, height: 0, getContext: () => context }
  drawQrCode(canvas as unknown as HTMLCanvasElement, text, { size, ink: '#000000' })
  expect([canvas.width, canvas.height]).toEqual([size, size])
  return { width: size, height: size, data }
}

describe('drawQrCode', () => {
  it.each([
    ['a session URL', URL],
    ['a long URL', `${URL}?${'x=1&'.repeat(60)}`],
    ['other letters', 'https://example.com/é?q=日本']
  ])('draws %s so that it reads back', (_, text) => {
    expect(decodeQR(photograph(text, 240, 0, 255))).toBe(text)
  })

  it('keeps a session URL encoded the same way', () => {
    const picture = qrModules(URL).map((row) => row.map((dark) => (dark ? '#' : '.')).join(''))
    expect(picture.join('\n')).toMatchSnapshot()
  })
})
