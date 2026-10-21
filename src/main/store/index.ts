import StoreModule from 'electron-store'
import type { AppStore } from './schema'
import { defaults } from './schema'

// Bundler may wrap ESM default as .default
const Store =
  typeof StoreModule === 'function'
    ? StoreModule
    : (StoreModule as { default: typeof StoreModule }).default

export const store = new Store<AppStore>({
  defaults,
  name: 'kleron-config',
  accessPropertiesByDotNotation: false
})

// WS29-1: the Explorer's AI filter was removed; drop the views it saved.
if (store.has('insights.savedViews' as never)) store.delete('insights.savedViews' as never)
