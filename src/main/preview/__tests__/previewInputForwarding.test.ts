import { afterEach, describe, expect, it } from 'vitest'
import {
  forwardedPreviewKeyCode,
  shouldForwardPreviewInput,
  type PreviewKeyInputLike
} from '../PreviewViewHost'

const realPlatform = process.platform

function setPlatform(p: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: p, configurable: true })
}

function input(overrides: Partial<PreviewKeyInputLike>): PreviewKeyInputLike {
  return {
    key: '',
    code: '',
    control: false,
    meta: false,
    alt: false,
    shift: false,
    ...overrides
  }
}

afterEach(() => {
  setPlatform(realPlatform)
})

describe('PreviewViewHost input forwarding (WS56-8)', () => {
  it('forwards Cmd-based shortcuts on macOS and ignores physical Ctrl', () => {
    setPlatform('darwin')

    expect(shouldForwardPreviewInput(input({ key: 'i', code: 'KeyI', meta: true }))).toBe(true)
    expect(shouldForwardPreviewInput(input({ key: 'k', code: 'KeyK', meta: true }))).toBe(true)
    // Option+R / Option+T / Option+W on macOS
    const optReload = input({ key: '®', code: 'KeyR', meta: true, alt: true })
    expect(shouldForwardPreviewInput(optReload)).toBe(true)
    expect(forwardedPreviewKeyCode(optReload)).toBe('r')

    const optNewTab = input({ key: '†', code: 'KeyT', meta: true, alt: true })
    expect(shouldForwardPreviewInput(optNewTab)).toBe(true)
    expect(forwardedPreviewKeyCode(optNewTab)).toBe('t')

    const optCloseTab = input({ key: '∑', code: 'KeyW', meta: true, alt: true })
    expect(shouldForwardPreviewInput(optCloseTab)).toBe(true)
    expect(forwardedPreviewKeyCode(optCloseTab)).toBe('w')

    const pin = input({ key: '>', code: 'Period', meta: true, shift: true })
    expect(shouldForwardPreviewInput(pin)).toBe(true)
    expect(forwardedPreviewKeyCode(pin)).toBe('.')

    expect(
      shouldForwardPreviewInput(
        input({ key: 'Backspace', code: 'Backspace', meta: true, shift: true })
      )
    ).toBe(true)
    expect(shouldForwardPreviewInput(input({ key: 'Escape', code: 'Escape' }))).toBe(true)

    // Physical Ctrl+I on macOS must NOT forward as primary modifier
    expect(shouldForwardPreviewInput(input({ key: 'i', code: 'KeyI', control: true }))).toBe(false)
  })

  it('forwards Ctrl-based shortcuts on Linux/Windows and ignores Meta', () => {
    setPlatform('linux')

    expect(shouldForwardPreviewInput(input({ key: 'i', code: 'KeyI', control: true }))).toBe(true)
    expect(shouldForwardPreviewInput(input({ key: 'k', code: 'KeyK', control: true }))).toBe(true)
    expect(
      shouldForwardPreviewInput(input({ key: 'r', code: 'KeyR', control: true, alt: true }))
    ).toBe(true)
    expect(
      shouldForwardPreviewInput(input({ key: 't', code: 'KeyT', control: true, alt: true }))
    ).toBe(true)
    expect(
      shouldForwardPreviewInput(input({ key: 'w', code: 'KeyW', control: true, alt: true }))
    ).toBe(true)
    expect(
      shouldForwardPreviewInput(input({ key: '>', code: 'Period', control: true, shift: true }))
    ).toBe(true)
    expect(
      shouldForwardPreviewInput(
        input({ key: 'Backspace', code: 'Backspace', control: true, shift: true })
      )
    ).toBe(true)
    expect(shouldForwardPreviewInput(input({ key: 'i', code: 'KeyI', meta: true }))).toBe(false)
  })
})
