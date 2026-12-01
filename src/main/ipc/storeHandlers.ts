import { store } from '../store'
import { ALLOWED_STORE_KEYS, ALLOWED_STORE_KEY_PREFIXES } from '../../shared/storeKeys'
import { handleIpc, handleSyncIpc } from './typedIpc'

const MAX_STORE_VALUE_BYTES = 64 * 1024

function assertAllowedKey(key: string): void {
  if (/(__proto__|constructor|prototype)/.test(key)) {
    throw new Error(`Disallowed store key: ${key}`)
  }
  if (ALLOWED_STORE_KEYS.has(key)) return
  if (ALLOWED_STORE_KEY_PREFIXES.some((p) => key.startsWith(p))) return
  throw new Error(`Unknown store key: ${key}`)
}

function assertValueSize(value: unknown): void {
  const json = JSON.stringify(value)
  if (json !== undefined && json.length > MAX_STORE_VALUE_BYTES) {
    throw new Error('Store value exceeds maximum size (64 KB)')
  }
}

export function registerStoreHandlers(): void {
  handleIpc('store:get', (_event, { key }: { key: string }) => store.get(key))
  handleIpc('store:set', (_event, { key, value }: { key: string; value: unknown }) => {
    assertAllowedKey(key)
    assertValueSize(value)
    store.set(key, value)
  })

  // Synchronous store:set for beforeunload flush — JsonFileStore.set() writes to disk synchronously
  // so this guarantees data is persisted before the renderer tears down.
  handleSyncIpc('store:setSync', (_event, { key, value }) => {
    try {
      assertAllowedKey(key)
      assertValueSize(value)
      store.set(key, value)
      return { ok: true }
    } catch (err) {
      // surfaced: returned to the renderer synchronously as ok:false
      return { ok: false, error: String(err) }
    }
  })
}
