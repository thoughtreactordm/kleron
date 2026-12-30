import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { RemoteDeviceSummary, RemoteGatewayStatus } from '@shared/remote/types'
import BottomBarRemoteDevices from '../BottomBarRemoteDevices.vue'

/**
 * The footer's device chip (R1-1). What matters is when it appears at all: a
 * paired phone in a pocket is not news, one watching this desk right now is.
 */
const PIXEL: RemoteDeviceSummary = {
  id: 'dev-1',
  name: 'Pixel 9 Pro',
  scope: 'control',
  createdAt: 1,
  lastSeenAt: 2,
  tailnetLogin: null
}

function status(over: Partial<RemoteGatewayStatus> = {}): RemoteGatewayStatus {
  return {
    running: true,
    port: 47821,
    error: null,
    devices: [PIXEL],
    connectedDeviceIds: [PIXEL.id],
    ...over
  }
}

let wrapper: VueWrapper | null = null

async function mount(value: RemoteGatewayStatus): Promise<Record<string, unknown>> {
  const api = stubWindowApi({ remoteStatus: vi.fn(async () => value) })
  wrapper = mountInApp(BottomBarRemoteDevices).wrapper
  await settle()
  return api
}

describe('BottomBarRemoteDevices', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('names the connected device, and counts it', async () => {
    await mount(status())
    expect(wrapper!.text()).toContain('1 device')
    expect(wrapper!.find('button').attributes('aria-label')).toContain('paired devices')
  })

  it('stays out of the footer when a paired device is not connected', async () => {
    await mount(status({ connectedDeviceIds: [] }))
    expect(wrapper!.find('button').exists()).toBe(false)
  })

  it('stays out of the footer when the gateway is off', async () => {
    await mount(status({ running: false, devices: [], connectedDeviceIds: [] }))
    expect(wrapper!.find('button').exists()).toBe(false)
  })

  it('counts every connected device', async () => {
    const second = { ...PIXEL, id: 'dev-2', name: 'Tablet' }
    await mount(status({ devices: [PIXEL, second], connectedDeviceIds: [PIXEL.id, second.id] }))
    expect(wrapper!.text()).toContain('2 devices')
  })
})
