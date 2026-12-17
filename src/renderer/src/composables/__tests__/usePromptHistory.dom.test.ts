import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { canCyclePromptHistory } from '../usePromptHistory'

function makeTextarea(value: string, start: number, end = start): HTMLTextAreaElement {
  const el = document.createElement('textarea')
  el.value = value
  el.setSelectionRange(start, end)
  return el
}

describe('canCyclePromptHistory', () => {
  it('allows cycling up and down when the textarea is empty', () => {
    const el = makeTextarea('', 0)
    expect(canCyclePromptHistory('up', el, '')).toBe(true)
    expect(canCyclePromptHistory('down', el, '')).toBe(true)
  })

  it('allows cycling up and down anywhere in a single-line prompt', () => {
    const text = 'single line prompt'
    for (const pos of [0, 6, text.length]) {
      const el = makeTextarea(text, pos)
      expect(canCyclePromptHistory('up', el, text)).toBe(true)
      expect(canCyclePromptHistory('down', el, text)).toBe(true)
    }
  })

  it('only cycles up on the first line and down on the last line of a multi-line prompt', () => {
    const text = 'line 1\nline 2\nline 3'
    // Line 1: indices 0..6
    for (const pos of [0, 3, 6]) {
      const el = makeTextarea(text, pos)
      expect(canCyclePromptHistory('up', el, text)).toBe(true)
      expect(canCyclePromptHistory('down', el, text)).toBe(false)
    }
    // Line 2: indices 7..13
    for (const pos of [7, 10, 13]) {
      const el = makeTextarea(text, pos)
      expect(canCyclePromptHistory('up', el, text)).toBe(false)
      expect(canCyclePromptHistory('down', el, text)).toBe(false)
    }
    // Line 3: indices 14..20
    for (const pos of [14, 17, 20]) {
      const el = makeTextarea(text, pos)
      expect(canCyclePromptHistory('up', el, text)).toBe(false)
      expect(canCyclePromptHistory('down', el, text)).toBe(true)
    }
  })

  it('does not cycle when a selection spans multiple lines', () => {
    const text = 'line 1\nline 2\nline 3'
    const topToMid = makeTextarea(text, 2, 10)
    expect(canCyclePromptHistory('up', topToMid, text)).toBe(false)
    expect(canCyclePromptHistory('down', topToMid, text)).toBe(false)

    const midToBottom = makeTextarea(text, 9, 18)
    expect(canCyclePromptHistory('up', midToBottom, text)).toBe(false)
    expect(canCyclePromptHistory('down', midToBottom, text)).toBe(false)

    const allSelected = makeTextarea(text, 0, text.length)
    expect(canCyclePromptHistory('up', allSelected, text)).toBe(false)
    expect(canCyclePromptHistory('down', allSelected, text)).toBe(false)
  })

  it('allows cycling when a single-line selection sits on the edge line', () => {
    const text = 'line 1\nline 2\nline 3'
    const selOnFirst = makeTextarea(text, 1, 5)
    expect(canCyclePromptHistory('up', selOnFirst, text)).toBe(true)
    expect(canCyclePromptHistory('down', selOnFirst, text)).toBe(false)

    const selOnLast = makeTextarea(text, 15, 19)
    expect(canCyclePromptHistory('up', selOnLast, text)).toBe(false)
    expect(canCyclePromptHistory('down', selOnLast, text)).toBe(true)
  })

  it('handles trailing newlines accurately', () => {
    const text = 'line 1\n'
    const onFirst = makeTextarea(text, 4)
    expect(canCyclePromptHistory('up', onFirst, text)).toBe(true)
    expect(canCyclePromptHistory('down', onFirst, text)).toBe(false)

    const onEmptySecond = makeTextarea(text, text.length)
    expect(canCyclePromptHistory('up', onEmptySecond, text)).toBe(false)
    expect(canCyclePromptHistory('down', onEmptySecond, text)).toBe(true)
  })

  describe('soft-wrapped lines', () => {
    // jsdom has no layout: wrap every 10 characters, 20px per line.
    const WRAP = 10
    const original = Range.prototype.getClientRects
    beforeEach(() => {
      Range.prototype.getClientRects = function (this: Range) {
        const top = Math.floor(this.startOffset / WRAP) * 20
        return [{ top }] as unknown as DOMRectList
      }
    })
    afterEach(() => {
      Range.prototype.getClientRects = original
    })

    function wrapped(value: string, pos: number): HTMLTextAreaElement {
      const el = makeTextarea(value, pos)
      Object.defineProperty(el, 'clientWidth', { value: 200 })
      return el
    }

    // Three visual lines: [0,10) [10,20) [20,25].
    const text = 'aaaa bbbb cccc dddd eeeee'

    it('moves the caret, not history, from anywhere past the first visual line', () => {
      // 10 is the start of line 2 and 11..14 its first word: the head of a word
      // must not read as the line above.
      for (const pos of [10, 11, 14, 19, 20, 25]) {
        expect(canCyclePromptHistory('up', wrapped(text, pos), text), `pos ${pos}`).toBe(false)
      }
      for (const pos of [0, 4, 9]) {
        expect(canCyclePromptHistory('up', wrapped(text, pos), text), `pos ${pos}`).toBe(true)
      }
    })

    it('cycles down only from the last visual line', () => {
      for (const pos of [0, 9, 10, 19]) {
        expect(canCyclePromptHistory('down', wrapped(text, pos), text), `pos ${pos}`).toBe(false)
      }
      for (const pos of [20, 22, 25]) {
        expect(canCyclePromptHistory('down', wrapped(text, pos), text), `pos ${pos}`).toBe(true)
      }
    })
  })

  it('falls back to newline check when target is not a textarea', () => {
    expect(canCyclePromptHistory('up', null, 'single line')).toBe(true)
    expect(canCyclePromptHistory('up', null, 'line 1\nline 2')).toBe(false)
    expect(canCyclePromptHistory('down', null, 'line 1\nline 2')).toBe(false)
  })
})
