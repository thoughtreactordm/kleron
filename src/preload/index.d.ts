import type { PreviewApi } from './preview'
import type { KleronApi } from './index'

// `window.api` is derived from the preload's own `api` object. Add a method in a domains module
// and its channel in `src/shared/ipc/contract.ts`, never here.
declare global {
  interface Window {
    kleron: {
      preview: PreviewApi
    }
    api: KleronApi
  }
}
