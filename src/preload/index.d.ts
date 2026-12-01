import type { ElectronAPI } from '@electron-toolkit/preload'
import type { PreviewApi } from './preview'
import type { KleronApi } from './index'

// `window.api` is derived from the preload's own `api` object (WS47-1): add a
// method in a `src/preload/domains/*` module and its channel in
// `src/shared/ipc/contract.ts`, never here.
declare global {
  interface Window {
    electron: ElectronAPI
    kleron: {
      preview: PreviewApi
    }
    api: KleronApi
  }
}
