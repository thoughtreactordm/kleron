import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DockviewApi } from 'dockview-core'
import type { VueWrapper } from '@vue/test-utils'
import MediaPanel from '@renderer/components/panels/MediaPanel.vue'
import { disposeMediaInstance, openMediaIn } from '@renderer/composables/useMediaPanel'
import { dockviewApi } from '@renderer/stores/layout'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

const PANEL = 'media:1'

describe('MediaPanel audio', () => {
  let wrapper: VueWrapper
  let decodes: ((peak: number) => void)[]
  let bars: number[]

  beforeEach(() => {
    decodes = []
    bars = []
    stubWindowApi({ fsReadFileBytes: vi.fn(async () => new Uint8Array(1)) })
    vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(1)))
    vi.stubGlobal(
      'AudioContext',
      class {
        close = vi.fn(async () => {})
        decodeAudioData = (): Promise<unknown> =>
          new Promise((resolve) =>
            decodes.push((peak) =>
              resolve({
                numberOfChannels: 1,
                getChannelData: () => new Float32Array(4096).fill(peak)
              })
            )
          )
      }
    )
    vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(100)
    vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(50)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      scale: () => {},
      clearRect: () => (bars = []),
      fillRect: (_x: number, _y: number, _w: number, height: number) => bars.push(height)
    } as never)
    const panel = {
      id: PANEL,
      api: { id: PANEL, updateParameters: vi.fn(), setTitle: vi.fn(), setActive: vi.fn() }
    }
    dockviewApi.value = {
      panels: [panel],
      getPanel: () => panel
    } as unknown as DockviewApi
  })
  afterEach(() => {
    wrapper.unmount()
    disposeMediaInstance(PANEL)
    dockviewApi.value = null
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function mountPanel(path: string): void {
    ;({ wrapper } = mountInApp(MediaPanel, {
      props: { params: { api: dockviewApi.value!.getPanel(PANEL)!.api, params: { path } } }
    }))
  }

  it('keeps the waveform of the file shown when an earlier file decodes last', async () => {
    mountPanel('/a/long.mp3')
    await vi.waitFor(() => expect(decodes.length).toBeGreaterThan(0))
    await settle()
    const earlier = [...decodes]

    await openMediaIn(PANEL, '/a/short.mp3')
    await vi.waitFor(() => expect(decodes).toHaveLength(earlier.length + 1))
    decodes.at(-1)!(0)
    await vi.waitFor(() => expect(Math.max(...bars)).toBe(1))

    earlier.forEach((finish) => finish(1))
    await settle()
    expect(Math.max(...bars)).toBe(1)
  })

  it('decodes the file of a restored panel once', async () => {
    mountPanel('/a/song.mp3')
    await vi.waitFor(() => expect(decodes.length).toBeGreaterThan(0))
    await settle()
    decodes.forEach((finish) => finish(1))
    await vi.waitFor(() => expect(bars.length).toBeGreaterThan(0))
    expect(decodes).toHaveLength(1)
  })

  it('removes its document listener when it closes while loading', async () => {
    const order: string[] = []
    const { addEventListener, removeEventListener } = document
    vi.spyOn(document, 'addEventListener').mockImplementation(function (this: Document, ...args) {
      if (args[0] === 'dragend') order.push('added')
      addEventListener.apply(this, args as never)
    })
    vi.spyOn(document, 'removeEventListener').mockImplementation(function (
      this: Document,
      ...args
    ) {
      if (args[0] === 'dragend') order.push('removed')
      removeEventListener.apply(this, args as never)
    })
    mountPanel('/a/song.mp3')
    wrapper.unmount()
    await settle()
    decodes.forEach((finish) => finish(1))
    await settle()
    expect(order).toEqual(['added', 'removed'])
  })
})
