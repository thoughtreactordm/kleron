import { describe, it, expect } from 'vitest'
import { widgetSdkSource } from '../widgetSdk'

describe('widgetSdkSource (origin lock — no srcdoc/* regression)', () => {
  const sdk = widgetSdkSource('todo', 'http://localhost:5173')

  it('injects the widget id and the parent origin', () => {
    expect(sdk).toContain('"todo"')
    expect(sdk).toContain('"http://localhost:5173"')
  })

  it('posts to the parent origin, never to "*"', () => {
    expect(sdk).toContain('parent.postMessage(msg, PARENT)')
    expect(sdk).not.toContain("'*'")
    expect(sdk).not.toContain('"*"')
  })

  it('drops inbound messages whose origin is not the parent', () => {
    expect(sdk).toContain('e.origin !== PARENT')
  })

  it('exposes the request bridge for privileged calls, not direct execution', () => {
    expect(sdk).toContain("type:'widget:call'")
    expect(sdk).toContain('window.kleron = kleron')
  })
})
