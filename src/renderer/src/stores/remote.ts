import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import type { RemoteDeviceSummary, RemoteGatewayStatus } from '@shared/remote/types'
import { notifyError } from '@renderer/utils/notifyError'

/**
 * The remote gateway's own state, shared by Settings → Remote and the footer's
 * device chip (R1-1). One store rather than a copy per consumer: main pushes
 * `remote:status` on every pairing, revoke and connection, so two readers would
 * otherwise each hold their own and disagree the moment one acted.
 */
export const useRemoteStore = defineStore('remote', () => {
  const status = ref<RemoteGatewayStatus | null>(null)
  let unsubscribe: (() => void) | null = null
  let listeners = 0

  const devices = computed<RemoteDeviceSummary[]>(() => status.value?.devices ?? [])
  const connectedIds = computed(() => new Set(status.value?.connectedDeviceIds ?? []))
  const connectedCount = computed(() => connectedIds.value.size)
  const running = computed(() => status.value?.running === true)

  async function refresh(): Promise<void> {
    try {
      status.value = await window.api.remoteStatus()
    } catch (err) {
      notifyError({
        title: 'Could not read the remote gateway status',
        error: err,
        description: 'The device list may be out of date until you reopen it.'
      })
    }
  }

  /**
   * Subscribe and read once. Returns the release for the caller's unmount: the
   * footer holds one for the window's life, a Settings tab one per visit.
   */
  function hydrate(): () => void {
    listeners += 1
    if (!unsubscribe) {
      unsubscribe = window.api.onRemoteStatus((next) => {
        status.value = next
      })
    }
    void refresh()
    let released = false
    return () => {
      if (released) return
      released = true
      listeners -= 1
      if (listeners > 0) return
      unsubscribe?.()
      unsubscribe = null
    }
  }

  async function revoke(device: RemoteDeviceSummary): Promise<void> {
    try {
      await window.api.remoteRevokeDevice(device.id)
      await refresh()
    } catch (err) {
      notifyError({ title: `Could not revoke ${device.name}`, error: err })
    }
  }

  async function disconnectAll(): Promise<void> {
    try {
      await window.api.remoteDisconnectAll()
      await refresh()
    } catch (err) {
      notifyError({ title: 'Could not turn remote access off', error: err })
    }
  }

  function lastSeen(device: RemoteDeviceSummary): string {
    if (!device.lastSeenAt) return 'Never connected'
    return `Last seen ${new Date(device.lastSeenAt).toLocaleString()}`
  }

  return {
    status,
    devices,
    connectedIds,
    connectedCount,
    running,
    hydrate,
    refresh,
    revoke,
    disconnectAll,
    lastSeen
  }
})
