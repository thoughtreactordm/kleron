import { invokeIpc, sendIpc, onIpc } from '../ipc'

export const terminalApi = {
  // Terminal IPC (WS-1)
  terminalSpawn: (opts: {
    id: string
    shell?: string
    command?: string
    stdinData?: string
    cwd?: string
    env?: Record<string, string>
    agentId?: string
    agentBrand?: string
    headless?: boolean
  }) => invokeIpc('terminal:spawn', opts),
  terminalListShells: () => invokeIpc('terminal:listShells'),
  terminalInput: (payload: { id: string; data: string }) => sendIpc('terminal:input', payload),
  terminalResize: (payload: { id: string; cols: number; rows: number }) =>
    sendIpc('terminal:resize', payload),
  terminalInterrupt: (payload: { id: string }) => invokeIpc('terminal:interrupt', payload),
  terminalKill: (payload: { id: string }) => invokeIpc('terminal:kill', payload),
  onTerminalData: (callback: (payload: { id: string; data: string }) => void): (() => void) =>
    onIpc('terminal:data', callback),
  onTerminalExit: (callback: (payload: { id: string; exitCode: number }) => void): (() => void) =>
    onIpc('terminal:exit', callback),

  // Remote-control session URL detected in terminal output
  onRemoteControlUrl: (callback: (payload: { id: string; url: string }) => void): (() => void) =>
    onIpc('terminal:remote-control-url', callback)
}
