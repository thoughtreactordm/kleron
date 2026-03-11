import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

// Custom APIs for renderer
const api = {
  openFolder: () => ipcRenderer.invoke('dialog:openFolder') as Promise<string | null>,
  setWindowTitle: (title: string) => ipcRenderer.invoke('window:setTitle', title) as Promise<void>,
  readDirectory: (dirPath: string) =>
    ipcRenderer.invoke('fs:readDirectory', dirPath) as Promise<
      Array<{
        name: string
        path: string
        type: 'file' | 'directory'
        ext?: string
        children?: unknown
      }>
    >,
  fs: {
    readFile: (filePath: string) =>
      ipcRenderer.invoke('fs:readFile', filePath) as Promise<string>,
    writeFile: (filePath: string, content: string) =>
      ipcRenderer.invoke('fs:writeFile', filePath, content) as Promise<void>,
    ensureDir: (dirPath: string) =>
      ipcRenderer.invoke('fs:ensureDir', dirPath) as Promise<void>,
    exists: (filePath: string) =>
      ipcRenderer.invoke('fs:exists', filePath) as Promise<boolean>
  },
  terminal: {
    spawn: (opts: { id: string; shell?: string; cwd?: string; env?: Record<string, string> }) =>
      ipcRenderer.invoke('terminal:spawn', opts) as Promise<string>,
    input: (payload: { id: string; data: string }) => ipcRenderer.send('terminal:input', payload),
    resize: (payload: { id: string; cols: number; rows: number }) =>
      ipcRenderer.send('terminal:resize', payload),
    kill: (payload: { id: string }) =>
      ipcRenderer.invoke('terminal:kill', payload) as Promise<void>,
    onData: (callback: (payload: { id: string; data: string }) => void): (() => void) => {
      const handler = (_: unknown, payload: { id: string; data: string }) => callback(payload)
      ipcRenderer.on('terminal:data', handler)
      return () => {
        ipcRenderer.removeListener('terminal:data', handler)
      }
    },
    onExit: (callback: (payload: { id: string; exitCode: number }) => void): (() => void) => {
      const handler = (_: unknown, payload: { id: string; exitCode: number }) => callback(payload)
      ipcRenderer.on('terminal:exit', handler)
      return () => {
        ipcRenderer.removeListener('terminal:exit', handler)
      }
    }
  }
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
