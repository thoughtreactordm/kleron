import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import SettingsRemote from '@renderer/components/settings/SettingsRemote.vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

/**
 * Pairing scope (spec-kleron-remote R1-4).
 *
 * Until this card, Settings paired every device as `read`, so a phone could
 * read a thread but its composer was refused. The choice is what makes the
 * device's reach a decision the owner takes at the desk, which is also why the
 * scope the code was opened with is shown beside it.
 */
describe('SettingsRemote — pairing scope', () => {
  let wrapper: VueWrapper
  let api: Record<string, unknown>

  beforeEach(() => {
    api = stubWindowApi({
      remoteStartPairing: vi.fn(async () => ({ code: '042917', expiresAt: Date.now() + 120_000 })),
      remoteStatus: vi.fn(async () => ({
        running: true,
        port: 47821,
        devices: [],
        connectedDeviceIds: [],
        error: null
      }))
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  /** Remote's card only renders once the feature is on. */
  async function openRemote(): Promise<VueWrapper> {
    const mounted = mountInApp(SettingsRemote)
    wrapper = mounted.wrapper
    useSettingsStore().set('remote.enabled', true)
    await settle()
    return wrapper
  }

  function pairButton(w: VueWrapper): ReturnType<VueWrapper['find']> {
    return w.findAll('button').filter((b) => b.text().includes('Pair device'))[0] as ReturnType<
      VueWrapper['find']
    >
  }

  it('defaults to control, so a paired phone can answer a Needs you', async () => {
    const w = await openRemote()
    // D11's default: the owner pairs at their own desk.
    expect(w.text()).toContain('Control')
    await pairButton(w).trigger('click')
    await settle()
    expect(api.remoteStartPairing).toHaveBeenCalledWith('control')
  })

  it('says what the code on screen grants', async () => {
    const w = await openRemote()
    await pairButton(w).trigger('click')
    await settle()
    expect(w.text()).toContain('042 917')
    expect(w.text()).toContain('send messages and answer prompts')
  })

  it('keeps a live code at the scope it was opened with', async () => {
    const w = await openRemote()
    await pairButton(w).trigger('click')
    await settle()
    // Changing the choice afterwards must not relabel a code already issued:
    // the gateway holds the scope from when it was opened.
    await w.find('button[role="radio"][value="read"]').trigger('click')
    await settle()
    expect(w.text()).toContain('send messages and answer prompts')
    expect(w.text()).not.toContain('read chats only')
  })

  it('pairs a read device when the owner picks Read only', async () => {
    const w = await openRemote()
    // Reka renders each option as a button with role="radio", not an <input>.
    const read = w.find('button[role="radio"][value="read"]')
    expect(read.exists()).toBe(true)
    await read.trigger('click')
    await settle()
    expect(read.attributes('aria-checked')).toBe('true')

    await pairButton(w).trigger('click')
    await settle()
    expect(api.remoteStartPairing).toHaveBeenCalledWith('read')
    expect(w.text()).toContain('read chats only')
  })
})
