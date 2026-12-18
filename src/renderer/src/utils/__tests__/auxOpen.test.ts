// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { auxOpenIntent, auxOpenListeners, delegatedAuxOpen } from '../auxOpen'

function mouse(type: string, init: MouseEventInit & { target?: EventTarget }): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  if (init.target) Object.defineProperty(event, 'target', { value: init.target })
  return event
}

describe('auxOpen (Q5)', () => {
  it('reads middle-click as reuse and Shift+middle-click as a new panel', () => {
    expect(auxOpenIntent(mouse('auxclick', { button: 1 }))).toEqual({ newPanel: false })
    expect(auxOpenIntent(mouse('auxclick', { button: 1, shiftKey: true }))).toEqual({
      newPanel: true
    })
    expect(auxOpenIntent(mouse('auxclick', { button: 2 }))).toBeNull()
  })

  it('opens only for a middle-click and swallows its auto-scroll press', () => {
    const open = vi.fn()
    const el = document.createElement('button')
    const { onAuxclick, onMousedown } = auxOpenListeners(open)

    onAuxclick(mouse('auxclick', { button: 2, target: el }))
    expect(open).not.toHaveBeenCalled()

    const press = mouse('mousedown', { button: 1, target: el })
    onMousedown(press)
    expect(press.defaultPrevented).toBe(true)

    onAuxclick(mouse('auxclick', { button: 1, shiftKey: true, target: el }))
    expect(open).toHaveBeenCalledWith({ newPanel: true }, expect.any(MouseEvent))
  })

  it('leaves presses off a delegated target alone, so the container still scrolls', () => {
    const open = vi.fn()
    const root = document.createElement('div')
    root.innerHTML = '<span class="pill" data-path="a.ts">a.ts</span><p>prose</p>'
    const pill = root.querySelector('.pill') as HTMLElement
    const prose = root.querySelector('p') as HTMLElement
    const { onAuxclick, onMousedown } = delegatedAuxOpen(
      (el) => el.closest<HTMLElement>('.pill')?.dataset.path,
      open
    )

    const off = mouse('mousedown', { button: 1, target: prose })
    onMousedown(off)
    expect(off.defaultPrevented).toBe(false)
    onAuxclick(mouse('auxclick', { button: 1, target: prose }))
    expect(open).not.toHaveBeenCalled()

    onAuxclick(mouse('auxclick', { button: 1, target: pill }))
    expect(open).toHaveBeenCalledWith('a.ts', { newPanel: false }, expect.any(MouseEvent))
  })
})
