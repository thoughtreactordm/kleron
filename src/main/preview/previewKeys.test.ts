import { describe, it, expect } from 'vitest'
import { parseKeyPress, pressCommitsText, resolveKey, splitTypedText } from './previewKeys'

describe('resolveKey', () => {
  it('gives named keys the virtual key code the browser acts on', () => {
    expect(resolveKey('Tab')).toEqual({ key: 'Tab', code: 'Tab', keyCode: 9 })
    expect(resolveKey('Enter')).toMatchObject({ keyCode: 13, text: '\r' })
    expect(resolveKey('F5')).toMatchObject({ key: 'F5', keyCode: 116 })
  })

  it('accepts aliases and any casing', () => {
    expect(resolveKey('esc')?.key).toBe('Escape')
    expect(resolveKey('arrowdown')?.key).toBe('ArrowDown')
    expect(resolveKey(' ')).toMatchObject({ code: 'Space', text: ' ' })
  })

  it('maps characters to their physical key', () => {
    expect(resolveKey('a')).toEqual({ key: 'a', code: 'KeyA', keyCode: 65, text: 'a' })
    expect(resolveKey('a', true)).toMatchObject({ key: 'A', text: 'A' })
    expect(resolveKey('7')).toMatchObject({ code: 'Digit7', keyCode: 55 })
    expect(resolveKey('/')).toMatchObject({ code: 'Slash', keyCode: 191 })
    expect(resolveKey('é')).toMatchObject({ key: 'é', text: 'é', keyCode: 0 })
  })

  it('rejects unknown multi-character names', () => {
    expect(resolveKey('Hyper')).toBeNull()
  })
})

describe('parseKeyPress', () => {
  it('parses chords and explicit modifiers into one mask', () => {
    const p = parseKeyPress('Shift+Tab')
    expect(p.label).toBe('Shift+Tab')
    expect(p.mask).toBe(8)
    expect(parseKeyPress('k', ['Control']).mask).toBe(2)
    expect(parseKeyPress('Ctrl+Alt+Delete').label).toBe('Alt+Control+Delete')
  })

  it('treats a lone or trailing plus as the plus key', () => {
    expect(parseKeyPress('+').definition.key).toBe('+')
    expect(parseKeyPress('Control++').definition.key).toBe('+')
  })

  it('fails with the valid options', () => {
    expect(() => parseKeyPress('Hyper+a')).toThrow(/Unknown modifier/)
    expect(() => parseKeyPress('Enterr')).toThrow(/Unknown key/)
  })

  it('only commits text without a shortcut modifier', () => {
    expect(pressCommitsText(parseKeyPress('a'))).toBe(true)
    expect(pressCommitsText(parseKeyPress('Shift+a'))).toBe(true)
    expect(pressCommitsText(parseKeyPress('Control+a'))).toBe(false)
    expect(pressCommitsText(parseKeyPress('Tab'))).toBe(false)
  })
})

describe('splitTypedText', () => {
  it('keeps plain text as one insert', () => {
    expect(splitTypedText('x'.repeat(200))).toEqual([{ kind: 'text', text: 'x'.repeat(200) }])
  })

  it('turns newlines and tabs into key presses', () => {
    expect(splitTypedText('a\nb\r\nc\td')).toEqual([
      { kind: 'text', text: 'a' },
      { kind: 'key', key: 'Enter' },
      { kind: 'text', text: 'b' },
      { kind: 'key', key: 'Enter' },
      { kind: 'text', text: 'c' },
      { kind: 'key', key: 'Tab' },
      { kind: 'text', text: 'd' }
    ])
  })
})
