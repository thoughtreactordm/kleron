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
      fs: {
        readFile: (filePath: string) => Promise<string>
        writeFile: (filePath: string, content: string) => Promise<void>
        ensureDir: (dirPath: string) => Promise<void>
        exists: (filePath: string) => Promise<boolean>
      }
      terminal: {
        spawn: (opts: {
          id: string
          shell?: string
          cwd?: string
          env?: Record<string, string>
        }) => Promise<string>
        input: (payload: { id: string; data: string }) => void
        resize: (payload: { id: string; cols: number; rows: number }) => void
        kill: (payload: { id: string }) => Promise<void>
        onData: (callback: (payload: { id: string; data: string }) => void) => () => void
        onExit: (callback: (payload: { id: string; exitCode: number }) => void) => () => void
      }
    }
  }
}
