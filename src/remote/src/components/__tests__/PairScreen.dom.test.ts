import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PairScreen from '../PairScreen.vue'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

/**
 * The remote client's first screen, mounted (review round 12).
 *
 * `960ffec` shipped a `PairScreen` that threw during `setup` — a module
 * constant read from a `ref()` initializer above its own declaration — and
 * lint, typecheck and `test:run` were all green on it. Only the browser smoke
 * run saw the blank screen. This puts a setup-time throw in CI, and guards the
 * prefill while it is here.
 *
 * It mounts through the renderer's own harness rather than a new one: nothing
 * about the client's components needs a second way to mount Nuxt UI.
 */
describe('PairScreen', () => {
  beforeEach(() => {
    stubWindowApi()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('renders its form', async () => {
    const { wrapper } = mountInApp(PairScreen)
    await settle()
    expect(wrapper.text()).toContain('Pair with your desktop')
    expect(wrapper.find('form').exists()).toBe(true)
    wrapper.unmount()
  })

  /** The address field, by the placeholder the smoke run fills. */
  function addressValue(wrapper: ReturnType<typeof mountInApp>['wrapper']): string {
    const input = wrapper.find<HTMLInputElement>(
      'input[placeholder="https://desktop.tailnet.ts.net"]'
    )
    expect(input.exists()).toBe(true)
    return input.element.value
  }

  it('prefills the address the dev server proxies: the page’s own origin', async () => {
    vi.stubGlobal('location', { origin: 'http://192.168.1.50:5173' })
    const { wrapper } = mountInApp(PairScreen)
    await settle()
    expect(addressValue(wrapper)).toBe('http://192.168.1.50:5173')
    wrapper.unmount()
  })

  it.each(['https://localhost', 'capacitor://localhost', 'ionic://localhost'])(
    'leaves the address empty in the packaged shell (%s)',
    async (origin) => {
      // There the origin is the app, not a desktop, and there is no proxy: the
      // tailnet address has to be typed.
      vi.stubGlobal('location', { origin })
      const { wrapper } = mountInApp(PairScreen)
      await settle()
      expect(addressValue(wrapper)).toBe('')
      wrapper.unmount()
    }
  )

  it('leaves it empty when there is no origin to read', async () => {
    vi.stubGlobal('location', undefined)
    const { wrapper } = mountInApp(PairScreen)
    await settle()
    expect(addressValue(wrapper)).toBe('')
    wrapper.unmount()
  })

  it('cannot be submitted until both the address and the code are there', async () => {
    vi.stubGlobal('location', { origin: 'http://192.168.1.50:5173' })
    const { wrapper } = mountInApp(PairScreen)
    await settle()
    const button = wrapper.find<HTMLButtonElement>('button[type="submit"]')
    // Prefilled address, no code yet.
    expect(button.element.disabled).toBe(true)
    await wrapper.find('input[placeholder="Paste or type the code"]').setValue('0'.repeat(32))
    await settle()
    expect(button.element.disabled).toBe(false)
    wrapper.unmount()
  })

  describe('opened from the desktop’s QR', () => {
    const fetchMock = vi.fn()
    beforeEach(() => {
      fetchMock.mockReset()
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ token: 't', device: { id: 'd1' } }), { status: 200 })
      )
      vi.stubGlobal('fetch', fetchMock)
    })

    it('redeems the code in the fragment without a tap, then takes it out of history', async () => {
      const replaceState = vi.fn()
      vi.stubGlobal('location', {
        origin: 'https://desktop.tail1234.ts.net',
        hash: '#pair=042917',
        pathname: '/'
      })
      vi.stubGlobal('history', { replaceState })
      const { wrapper } = mountInApp(PairScreen)
      await settle()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://desktop.tail1234.ts.net/pair')
      expect(JSON.parse(String(init.body)).code).toBe('042917')
      // Spent codes must not sit in history for the back button to replay.
      expect(replaceState).toHaveBeenCalledWith(null, '', '/')
      expect(wrapper.findComponent(PairScreen).emitted('paired')).toHaveLength(1)
      wrapper.unmount()
    })

    it('ignores a fragment that is not a pairing code', async () => {
      vi.stubGlobal('location', { origin: 'https://desktop.tail1234.ts.net', hash: '#pair=abc' })
      const { wrapper } = mountInApp(PairScreen)
      await settle()
      expect(fetchMock).not.toHaveBeenCalled()
      wrapper.unmount()
    })

    it('submits on the sixth typed digit, spaces and all', async () => {
      vi.stubGlobal('location', { origin: 'https://desktop.tail1234.ts.net', hash: '' })
      const { wrapper } = mountInApp(PairScreen)
      await settle()
      await wrapper.find('input[placeholder="Paste or type the code"]').setValue('042 917')
      await settle()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(JSON.parse(String(init.body)).code).toBe('042917')
      wrapper.unmount()
    })
  })
})
