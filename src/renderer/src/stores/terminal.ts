import { defineStore } from 'pinia'
import type { TerminalTab } from '../types/terminal'
import { useTimelineStore } from './timeline'
import { useSettingsStore } from './settings'
import { handleAgentTerminalExit } from '../reviewBridgeHandler'

const isWin = typeof window !== 'undefined' && navigator.platform.toLowerCase().includes('win')

let exitListenerUnsub: (() => void) | null = null

function generateId(): string {
  return crypto.randomUUID()
}

function resolveDefaultShell(setting: 'auto' | 'powershell' | 'bash'): 'powershell' | 'bash' {
  if (setting === 'auto') return isWin ? 'powershell' : 'bash'
  return setting
}

export const useTerminalStore = defineStore('terminal', {
  state: () => ({
    tabs: [] as TerminalTab[],
    activeTabId: null as string | null,
    pendingFocusTabId: null as string | null
  }),

  getters: {
    activeTab(state): TerminalTab | null {
      if (!state.activeTabId) return null
      return state.tabs.find((t) => t.id === state.activeTabId) ?? null
    },
    runningAgentCount(state): number {
      return state.tabs.filter((t) => t.agentId && t.status === 'running').length
    }
  },

  actions: {
    openTab(opts: {
      shell?: 'powershell' | 'bash'
      cwd: string
      agentId?: string
      command?: string
      baselineSha?: string
      untrackedBaseline?: string[]
      executionMode?: 'auto' | 'confirm'
    }): string {
      if (!exitListenerUnsub) {
        exitListenerUnsub = window.api.onTerminalExit((payload) => {
          const t = this.tabs.find((x) => x.id === payload.id)
          if (t) {
            t.status = 'exited'
            t.exitCode = payload.exitCode
            const timeline = useTimelineStore()
            const toast = useToast()
            const isAgent = !!t.agentId
            const exitCode = payload.exitCode ?? -1
            if (isAgent) {
              const details: Record<string, unknown> =
                exitCode !== 0
                  ? {
                      exitCode,
                      shell: t.shell,
                      cwd: t.cwd,
                      command: t.command ?? null,
                      output: t.outputBuffer
                        ? t.outputBuffer.length > 8192
                          ? `... (truncated) ${t.outputBuffer.slice(-8192)}`
                          : t.outputBuffer
                        : null
                    }
                  : {}
              timeline.addEvent({
                type: exitCode === 0 ? 'agent:complete' : 'agent:error',
                terminalId: t.id,
                agentLabel: t.agentId,
                message: exitCode === 0 ? 'Agent finished' : `Agent exited with code ${exitCode}`,
                ...(Object.keys(details).length > 0 && { details })
              })
              if (exitCode !== 0) {
                toast.add({
                  title: 'Agent failed',
                  description: `${t.agentId} exited with code ${exitCode}. Check the terminal for details.`,
                  color: 'error',
                  icon: 'i-lucide-alert-circle'
                })
              }
              handleAgentTerminalExit(payload.id)
            } else {
              timeline.addEvent({
                type: 'terminal:closed',
                terminalId: t.id,
                message:
                  exitCode === 0 ? 'Terminal closed' : `Terminal exited with code ${exitCode}`
              })
            }
          }
        })
      }

      const settingsStore = useSettingsStore()
      const shell = opts.shell ?? resolveDefaultShell(settingsStore.get('terminal.defaultShell'))
      const id = generateId()
      const title = shell === 'powershell' ? 'PowerShell' : 'Bash'

      const tab: TerminalTab = {
        id,
        title,
        shell,
        cwd: opts.cwd,
        agentId: opts.agentId,
        status: 'running',
        baselineSha: opts.baselineSha,
        untrackedBaseline: opts.untrackedBaseline,
        executionMode: opts.executionMode,
        outputBuffer: '',
        command: opts.command
      }

      this.tabs.push(tab)
      this.activeTabId = id
      this.pendingFocusTabId = id

      const timeline = useTimelineStore()
      if (opts.agentId) {
        timeline.addEvent({
          type: 'agent:started',
          terminalId: id,
          agentLabel: opts.agentId,
          message: `Started ${opts.agentId}`
        })
      } else {
        timeline.addEvent({
          type: 'terminal:opened',
          terminalId: id,
          message: `${title} opened`
        })
      }

      window.api
        .terminalSpawn({
          id,
          // Let main process resolve the actual shell binary (pwsh → powershell.exe fallback)
          shell: shell === 'powershell' ? undefined : shell,
          command: opts.command,
          cwd: opts.cwd
        })
        .catch((err) => {
          console.error('[terminal] spawn failed:', err)
          const t = this.tabs.find((x) => x.id === id)
          if (t) {
            t.status = 'exited'
            t.exitCode = -1
          }
        })

      return id
    },

    closeTab(id: string): void {
      const idx = this.tabs.findIndex((t) => t.id === id)
      if (idx === -1) return

      window.api.terminalKill({ id })
      this.tabs.splice(idx, 1)

      if (this.activeTabId === id) {
        const last = this.tabs[this.tabs.length - 1] ?? null
        this.activeTabId = last ? last.id : null
      }
    },

    setActive(id: string): void {
      if (this.tabs.some((t) => t.id === id)) {
        this.activeTabId = id
      }
    },

    killAll(): void {
      for (const tab of this.tabs) {
        if (tab.status === 'running') {
          window.api.terminalKill({ id: tab.id })
        }
      }
      this.tabs = []
      this.activeTabId = null
    },

    appendOutput(id: string, data: string): void {
      const tab = this.tabs.find((t) => t.id === id)
      if (tab) {
        tab.outputBuffer = (tab.outputBuffer ?? '') + data
      }
    }
  }
})
