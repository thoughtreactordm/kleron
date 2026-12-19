import { describe, expect, it, vi } from 'vitest'
import { PickerController, type PickerEventSink } from './picker'
import type { PreviewSessionManager } from './PreviewSessionManager'

interface FakeManager {
  manager: PreviewSessionManager
  enableDomain: ReturnType<typeof vi.fn>
  sendCommand: ReturnType<typeof vi.fn>
  onCdpEvent: ReturnType<typeof vi.fn>
  unsubscribe: ReturnType<typeof vi.fn>
  emit: (method: string, params: unknown) => void
}

function createFakeManager(): FakeManager {
  let listener: ((method: string, params: unknown) => void) | null = null
  const enableDomain = vi.fn().mockResolvedValue(undefined)
  const sendCommand = vi.fn().mockResolvedValue({ node: { backendNodeId: 101 } })
  const unsubscribe = vi.fn(() => {
    listener = null
  })
  const onCdpEvent = vi.fn((_sessionId: string, cb: (method: string, params: unknown) => void) => {
    listener = cb
    return unsubscribe
  })

  const manager = {
    enableDomain,
    sendCommand,
    onCdpEvent
  } as unknown as PreviewSessionManager

  return {
    manager,
    enableDomain,
    sendCommand,
    onCdpEvent,
    unsubscribe,
    emit(method: string, params: unknown) {
      listener?.(method, params)
    }
  }
}

describe('PickerController', () => {
  it('auto-exits on pick in single-pick mode and forwards sessionId', async () => {
    const fake = createFakeManager()
    const sink: PickerEventSink = { onHover: vi.fn(), onPick: vi.fn() }
    const picker = new PickerController(fake.manager, sink)

    await picker.enterPicker('s1')
    expect(picker.isPicking('s1')).toBe(true)
    expect(picker.isMultiPicking('s1')).toBe(false)

    fake.emit('Overlay.inspectNodeRequested', { backendNodeId: 77 })
    await Promise.resolve()

    expect(sink.onPick).toHaveBeenCalledWith({ sessionId: 's1', backendNodeId: 77, multi: false })
    expect(picker.isPicking('s1')).toBe(false)
    expect(fake.sendCommand).toHaveBeenCalledWith('s1', 'Overlay.setInspectMode', {
      mode: 'none',
      highlightConfig: {}
    })
  })

  it('stays active and re-arms Overlay.setInspectMode in multi-pick mode', async () => {
    const fake = createFakeManager()
    const sink: PickerEventSink = { onHover: vi.fn(), onPick: vi.fn() }
    const picker = new PickerController(fake.manager, sink)

    await picker.enterPicker('s1', { multi: true })
    expect(picker.isMultiPicking('s1')).toBe(true)

    fake.sendCommand.mockClear()
    fake.emit('Overlay.inspectNodeRequested', { backendNodeId: 11 })
    fake.emit('Overlay.inspectNodeRequested', { backendNodeId: 22 })
    await Promise.resolve()

    expect(sink.onPick).toHaveBeenNthCalledWith(1, {
      sessionId: 's1',
      backendNodeId: 11,
      multi: true
    })
    expect(sink.onPick).toHaveBeenNthCalledWith(2, {
      sessionId: 's1',
      backendNodeId: 22,
      multi: true
    })
    expect(picker.isPicking('s1')).toBe(true)
    expect(picker.isMultiPicking('s1')).toBe(true)
    expect(fake.sendCommand).toHaveBeenCalledWith(
      's1',
      'Overlay.setInspectMode',
      expect.objectContaining({ mode: 'searchForNode' })
    )
  })

  it('guards concurrent enterPicker calls against duplicate subscriptions', async () => {
    const fake = createFakeManager()
    let releaseEnable!: () => void
    fake.enableDomain.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseEnable = resolve
        })
    )
    const sink: PickerEventSink = { onHover: vi.fn(), onPick: vi.fn() }
    const picker = new PickerController(fake.manager, sink)

    const p1 = picker.enterPicker('s1', { multi: false })
    const p2 = picker.enterPicker('s1', { multi: true })
    releaseEnable()
    await Promise.all([p1, p2])

    expect(fake.onCdpEvent).toHaveBeenCalledTimes(1)
    expect(picker.isMultiPicking('s1')).toBe(true)
  })

  it('passes showInfo: false and themed highlightRgb in multi-pick mode and updates live', async () => {
    const fake = createFakeManager()
    const sink: PickerEventSink = { onHover: vi.fn(), onPick: vi.fn() }
    const picker = new PickerController(fake.manager, sink)

    await picker.enterPicker('s1', { multi: true, highlightRgb: { r: 16, g: 185, b: 129 } })
    expect(fake.sendCommand).toHaveBeenCalledWith('s1', 'Overlay.setInspectMode', {
      mode: 'searchForNode',
      highlightConfig: expect.objectContaining({
        showInfo: false,
        contentColor: { r: 16, g: 185, b: 129, a: 0.12 },
        marginColor: { r: 0, g: 0, b: 0, a: 0 }
      })
    })

    fake.sendCommand.mockClear()
    await picker.updateHighlightTheme('s1', { r: 236, g: 72, b: 153 })
    expect(fake.sendCommand).toHaveBeenCalledWith('s1', 'Overlay.setInspectMode', {
      mode: 'searchForNode',
      highlightConfig: expect.objectContaining({
        showInfo: false,
        contentColor: { r: 236, g: 72, b: 153, a: 0.12 }
      })
    })
  })

  it('drops late hover resolutions after picker exits', async () => {
    const fake = createFakeManager()
    let resolveDescribe!: (value: { node: { backendNodeId: number } }) => void
    fake.sendCommand.mockImplementation((_sessionId: string, method: string) => {
      if (method === 'DOM.describeNode') {
        return new Promise((resolve) => {
          resolveDescribe = resolve
        })
      }
      return Promise.resolve({})
    })
    const sink: PickerEventSink = { onHover: vi.fn(), onPick: vi.fn() }
    const picker = new PickerController(fake.manager, sink)

    await picker.enterPicker('s1')
    fake.emit('Overlay.nodeHighlightRequested', { nodeId: 5 })
    await picker.exitPicker('s1')
    resolveDescribe({ node: { backendNodeId: 55 } })
    await Promise.resolve()

    expect(sink.onHover).not.toHaveBeenCalled()
  })
})
