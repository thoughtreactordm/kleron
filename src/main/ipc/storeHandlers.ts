import { store } from '../store'
import {
  ALLOWED_STORE_KEYS,
  ALLOWED_STORE_KEY_PREFIXES,
  assertStoreValueSize
} from '../../shared/storeKeys'
import { handleIpc, handleSyncIpc } from './typedIpc'

function assertAllowedKey(key: string): void {
  if (/(__proto__|constructor|prototype)/.test(key)) {
    throw new Error(`Disallowed store key: ${key}`)
  }
  if (ALLOWED_STORE_KEYS.has(key)) return
  if (ALLOWED_STORE_KEY_PREFIXES.some((p) => key.startsWith(p))) return
  throw new Error(`Unknown store key: ${key}`)
}

export function registerStoreHandlers(): void {
  handleIpc('store:get', (_event, { key }: { key: string }) => store.get(key))
  handleIpc('store:set', (_event, { key, value }: { key: string; value: unknown }) => {
    assertAllowedKey(key)
    assertStoreValueSize(value)
    store.set(key, value)
  })

  // Synchronous store:set for beforeunload flush — JsonFileStore.set() writes to disk synchronously
  // so this guarantees data is persisted before the renderer tears down.
  handleSyncIpc('store:setSync', (_event, { key, value }) => {
    try {
      assertAllowedKey(key)
      assertStoreValueSize(value)
      store.set(key, value)
      return { ok: true }
    } catch (err) {
      // surfaced: returned to the renderer synchronously as ok:false
      return { ok: false, error: String(err) }
    }
  })
}
