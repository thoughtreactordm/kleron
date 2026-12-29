import { describe, expect, it, vi } from 'vitest'
import { BrowserAnnotationController, type AnnotationEventSink } from './annotationController'
import type { AnnotationOverlayTheme } from '@shared/preview/annotations'
import type { PreviewSessionManager } from './PreviewSessionManager'
import type { PickerController } from './picker'

const sampleTheme: AnnotationOverlayTheme = {
  mode: 'dark',
  primaryHex: '#10b981',
  primaryStrongHex: '#6ee7b7',
  primaryRgb: { r: 16, g: 185, b: 129 },
  textHex: '#f59e0b',
  textStrongHex: '#fcd34d',
  textRgb: { r: 245, g: 158, b: 11 },
  surfaceHex: '#111827',
  surfaceElevatedHex: '#1f2937',
  borderHex: '#374151',
  textBaseHex: '#f9fafb',
  textMutedHex: '#9ca3af',
  onPrimaryHex: '#052e16',
  onTextHex: '#111827',
  fontSans: 'Inter, sans-serif',
  fontMono: 'JetBrains Mono, monospace',
  radius: '8px'
}

interface AnnotationHarness {
  controller: BrowserAnnotationController
  manager: PreviewSessionManager
  picker: PickerController
  sink: AnnotationEventSink
  sendCommand: ReturnType<typeof vi.fn>
  enableDomain: ReturnType<typeof vi.fn>
  session: {
    id: string
    status: 'ready'
    debuggerAttached: boolean
    projectRoot: string
    activeTabId: string
  }
  emit: (method: string, params: unknown) => void
}

function createHarness(): AnnotationHarness {
  let cdpListener: ((method: string, params: unknown) => void) | null = null
  const session = {
    id: 's1',
    status: 'ready' as const,
    debuggerAttached: true,
    projectRoot: '/repo',
    activeTabId: 'tab-1'
  }
  const enableDomain = vi.fn().mockResolvedValue(undefined)
  const sendCommand = vi.fn().mockImplementation(async (_sid: string, method: string) => {
    if (method === 'DOM.resolveNode') return { object: { objectId: 'obj-1' } }
    if (method === 'Runtime.callFunctionOn') {
      return {
        result: {
          value: {
            selector: '#hero-btn',
            tag: 'button',
            rect: { x: 10, y: 20, w: 120, h: 40 },
            htmlSnippet: '<button id="hero-btn">Save</button>',
            rawSource: '1:/repo/src/Hero.vue:15:4:Hero',
            pageUrl: 'http://localhost:5173/dashboard'
          }
        }
      }
    }
    if (method === 'Runtime.evaluate') return { result: { value: true } }
    return {}
  })
  const onCdpEvent = vi.fn((_sid: string, cb: (method: string, params: unknown) => void) => {
    cdpListener = cb
    return () => {
      cdpListener = null
    }
  })

  const manager = {
    get: vi.fn((id: string) => (id === 's1' ? session : null)),
    enableDomain,
    sendCommand,
    onCdpEvent
  } as unknown as PreviewSessionManager

  let multiPicking = false
  const picker = {
    enterPicker: vi.fn(async (_sid: string, opts?: { multi?: boolean }) => {
      multiPicking = Boolean(opts?.multi)
    }),
    exitPicker: vi.fn(async () => {
      multiPicking = false
    }),
    updateHighlightTheme: vi.fn(async () => undefined),
    isMultiPicking: vi.fn(() => multiPicking)
  } as unknown as PickerController

  const sink: AnnotationEventSink = {
    onDomPicked: vi.fn(),
    onTextCaptured: vi.fn(),
    onModeChanged: vi.fn()
  }

  const controller = new BrowserAnnotationController(manager, picker, sink)

  return {
    controller,
    manager,
    picker,
    sink,
    sendCommand,
    enableDomain,
    session,
    emit(method: string, params: unknown) {
      cdpListener?.(method, params)
    }
  }
}

describe('BrowserAnnotationController', () => {
  it('transitions cleanly across off -> dom -> text -> off', async () => {
    const h = createHarness()

    await h.controller.setMode('s1', 'dom')
    expect(h.controller.getMode('s1')).toBe('dom')
    expect(h.picker.enterPicker).toHaveBeenCalledWith('s1', { multi: true })
    expect(h.sink.onModeChanged).toHaveBeenLastCalledWith({ sessionId: 's1', mode: 'dom' })

    await h.controller.setMode('s1', 'text')
    expect(h.controller.getMode('s1')).toBe('text')
    expect(h.picker.exitPicker).toHaveBeenCalledWith('s1')
    expect(h.sendCommand).toHaveBeenCalledWith('s1', 'Runtime.addBinding', {
      name: '__kleronAnnotationEmit'
    })
    expect(h.sink.onModeChanged).toHaveBeenLastCalledWith({ sessionId: 's1', mode: 'text' })

    await h.controller.setMode('s1', 'off')
    expect(h.controller.getMode('s1')).toBe('off')
    expect(h.sink.onModeChanged).toHaveBeenLastCalledWith({ sessionId: 's1', mode: 'off' })
  })

  it('can turn text mode back on after a switch to dom mode failed', async () => {
    const h = createHarness()
    await h.controller.setMode('s1', 'text')
    vi.mocked(h.picker.enterPicker).mockRejectedValueOnce(new Error('inspect mode failed'))
    await expect(h.controller.setMode('s1', 'dom')).rejects.toThrow('inspect mode failed')
    expect(h.controller.getMode('s1')).toBe('off')

    h.sendCommand.mockClear()
    await h.controller.setMode('s1', 'text')
    expect(h.sendCommand).toHaveBeenCalledWith('s1', 'Runtime.addBinding', {
      name: '__kleronAnnotationEmit'
    })
  })

  it('forwards theme RGB to picker, pushes theme with syncPins, and renders hover pill only in dom mode', async () => {
    const h = createHarness()

    await h.controller.setMode('s1', 'dom', sampleTheme)
    expect(h.picker.enterPicker).toHaveBeenCalledWith('s1', {
      multi: true,
      highlightRgb: sampleTheme.primaryRgb
    })

    const nextTheme: AnnotationOverlayTheme = {
      ...sampleTheme,
      primaryHex: '#ec4899',
      primaryRgb: { r: 236, g: 72, b: 153 }
    }
    await h.controller.syncPins('s1', [], nextTheme)
    expect(h.picker.updateHighlightTheme).toHaveBeenCalledWith('s1', nextTheme.primaryRgb)
    expect(h.sendCommand).toHaveBeenCalledWith(
      's1',
      'Runtime.evaluate',
      expect.objectContaining({
        expression: expect.stringContaining('window.__kleronAnnotations.setTheme(')
      })
    )

    h.sendCommand.mockImplementation(async (_sid: string, method: string) => {
      if (method === 'DOM.resolveNode') return { object: { objectId: 'hover-obj' } }
      if (method === 'Runtime.callFunctionOn') {
        return {
          result: {
            value: {
              selector: 'button.submit',
              label: 'button.submit',
              width: 120,
              height: 36,
              rawSource: '1:/repo/src/Form.vue:42:3:Form'
            }
          }
        }
      }
      return { result: { value: true } }
    })

    await h.controller.handleMultiDomHover('s1', 77)
    expect(h.sendCommand).toHaveBeenCalledWith(
      's1',
      'Runtime.evaluate',
      expect.objectContaining({
        expression: expect.stringContaining('"sourceLabel":"Form.vue:42"')
      })
    )

    h.sendCommand.mockClear()
    await h.controller.setMode('s1', 'off')
    h.sendCommand.mockClear()
    await h.controller.handleMultiDomHover('s1', 88)
    expect(h.sendCommand).not.toHaveBeenCalled()
  })

  it('extracts multi-picked DOM nodes with normalized source bindings', async () => {
    const h = createHarness()
    await h.controller.handleMultiDomPick('s1', 99)

    expect(h.sink.onDomPicked).toHaveBeenCalledWith({
      sessionId: 's1',
      tabId: 'tab-1',
      pageUrl: 'http://localhost:5173/dashboard',
      node: {
        selector: '#hero-btn',
        tag: 'button',
        rect: { x: 10, y: 20, w: 120, h: 40 },
        htmlSnippet: '<button id="hero-btn">Save</button>',
        backendNodeId: 99,
        sourceBinding: {
          file: 'src/Hero.vue',
          line: 15,
          column: 4,
          componentName: 'Hero'
        }
      }
    })
    expect(h.sendCommand).toHaveBeenCalledWith('s1', 'Runtime.releaseObject', {
      objectId: 'obj-1'
    })
  })

  it('captures highlighted text from Runtime.bindingCalled only while in text mode', async () => {
    const h = createHarness()
    await h.controller.setMode('s1', 'text')

    h.emit('Runtime.bindingCalled', {
      name: '__kleronAnnotationEmit',
      payload: JSON.stringify({
        quote: 'Save changes',
        selector: 'main > p:nth-of-type(2)',
        rect: { x: 4, y: 8, w: 90, h: 16 },
        rawSource: '1:/repo/src/Copy.vue:22:3',
        pageUrl: 'http://localhost:5173/'
      })
    })

    expect(h.sink.onTextCaptured).toHaveBeenCalledWith({
      sessionId: 's1',
      tabId: 'tab-1',
      capture: {
        quote: 'Save changes',
        selector: 'main > p:nth-of-type(2)',
        rect: { x: 4, y: 8, w: 90, h: 16 },
        sourceBinding: {
          file: 'src/Copy.vue',
          line: 22,
          column: 3
        },
        pageUrl: 'http://localhost:5173/'
      }
    })

    ;(h.sink.onTextCaptured as ReturnType<typeof vi.fn>).mockClear()
    await h.controller.setMode('s1', 'off')
    h.emit('Runtime.bindingCalled', {
      name: '__kleronAnnotationEmit',
      payload: JSON.stringify({ quote: 'Late', selector: 'p', rawSource: null, pageUrl: '' })
    })
    expect(h.sink.onTextCaptured).not.toHaveBeenCalled()
  })

  it('syncs pins, scrolls to targets, and captures current selection', async () => {
    const h = createHarness()
    h.sendCommand.mockImplementation(
      async (_sid: string, method: string, params?: { expression?: string }) => {
        if (method === 'Runtime.evaluate' && params?.expression?.includes('captureSelection')) {
          return {
            result: {
              value: {
                quote: 'Manual quote',
                selector: 'h1',
                rawSource: '1:/repo/src/Title.vue:3:1:Title',
                pageUrl: 'http://localhost:5173/'
              }
            }
          }
        }
        return { result: { value: true } }
      }
    )

    const captured = await h.controller.captureCurrentTextSelection('s1')
    expect(captured?.quote).toBe('Manual quote')
    expect(captured?.sourceBinding).toEqual({
      file: 'src/Title.vue',
      line: 3,
      column: 1,
      componentName: 'Title'
    })

    await h.controller.syncPins('s1', [
      {
        itemId: 'i1',
        index: 1,
        kind: 'dom-nodes',
        targets: [{ label: '1', selector: '#hero-btn' }]
      }
    ])
    expect(h.sendCommand).toHaveBeenCalledWith(
      's1',
      'Runtime.evaluate',
      expect.objectContaining({
        expression: expect.stringContaining('window.__kleronAnnotations.renderPins(')
      })
    )

    await h.controller.scrollToTarget('s1', { selector: '#hero-btn' })
    expect(h.sendCommand).toHaveBeenCalledWith(
      's1',
      'Runtime.evaluate',
      expect.objectContaining({
        expression: 'window.__kleronAnnotations.scrollToTarget("#hero-btn")'
      })
    )
  })

  it('logs diagnostic warning on failed DOM extraction and resets on navigation', async () => {
    const h = createHarness()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.sendCommand.mockImplementation(async (_sid: string, method: string) => {
      if (method === 'DOM.resolveNode') return { object: {} }
      return { result: { value: true } }
    })

    await h.controller.handleMultiDomPick('s1', 404)
    expect(warnSpy).toHaveBeenCalled()
    expect(h.sink.onDomPicked).not.toHaveBeenCalled()

    await h.controller.setMode('s1', 'text')
    h.controller.handleNavigated('s1')
    expect(h.controller.getMode('s1')).toBe('off')
    expect(h.sink.onModeChanged).toHaveBeenLastCalledWith({ sessionId: 's1', mode: 'off' })
    warnSpy.mockRestore()
  })

  it('tells the page to stop annotating when it navigates', async () => {
    const h = createHarness()
    const evaluated = (): string[] =>
      h.sendCommand.mock.calls
        .filter(([, method]) => method === 'Runtime.evaluate')
        .map(([, , params]) => (params as { expression: string }).expression)

    await h.controller.setMode('s1', 'text')
    h.controller.handleNavigated('s1')
    expect(evaluated().at(-1)).toContain('setTextMode(false)')

    await h.controller.setMode('s1', 'dom')
    h.controller.handleNavigated('s1')
    expect(evaluated().at(-1)).toContain('setHover(null)')
  })
})
