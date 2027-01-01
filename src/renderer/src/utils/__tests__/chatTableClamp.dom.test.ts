import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renderMarkdown } from '../markdown'

let measured: (() => void)[]

beforeEach(() => {
  measured = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measured.push(callback)
      }
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  // happy-dom has no layout: every row is 40px high, below a 40px header.
  const rowIndex = (el: HTMLElement): number => [...(el.parentElement?.children ?? [])].indexOf(el)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return 40 + rowIndex(this) * 40
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

/** Show a reply as it stands after `rows` rows have arrived, as each streamed update does. */
function stream(rows: number): HTMLButtonElement {
  const lines = Array.from({ length: rows }, (_, i) => `| row ${i} | ${i} |`)
  const message = document.createElement('div')
  message.innerHTML = renderMarkdown(['| Name | Value |', '|---|---|', ...lines].join('\n'))
  document.body.replaceChildren(message)
  measured.at(-1)?.()
  return document.querySelector<HTMLButtonElement>('.chat-table-toggle')!
}

it('keeps a table open that the user opened while the reply still adds rows', () => {
  const button = stream(8)
  expect(button.textContent).toBe('Show 3 more rows')
  button.click()
  expect(button.textContent).toBe('Show less')
  expect(stream(9).textContent).toBe('Show less')
  stream(10).click()
  expect(stream(11).textContent).toBe('Show 6 more rows')
})
