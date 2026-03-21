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
  name: 'allurbase-config',
  accessPropertiesByDotNotation: false
})
