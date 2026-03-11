import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  interface Window {
    electron: ElectronAPI
    api: {
      openFolder: () => Promise<string | null>
      setWindowTitle: (title: string) => Promise<void>
      readDirectory: (path: string) => Promise<
        Array<{
          name: string
          path: string
          type: 'file' | 'directory'
          ext?: string
          children?: unknown
        }>
      >
    }
  }
}
