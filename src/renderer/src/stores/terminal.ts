import { defineStore } from 'pinia'
import type { TerminalTab, TerminalPane } from '../types/terminal'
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
    panes: [] as TerminalPane[],
    activePaneId: null as string | null,
    pendingFocusTabId: null as string | null
  }),

  getters: {
    activePane(state): TerminalPane | null {
      if (!state.activePaneId) return null
      return state.panes.find((p) => p.id === state.activePaneId) ?? null
    },
    activeTab(): TerminalTab | null {
      const pane = this.activePane
      if (!pane || !pane.activeTabId) return null
      return pane.tabs.find((t) => t.id === pane.activeTabId) ?? null
    },
    /** Compat getter — returns active pane's activeTabId */
    activeTabId(): string | null {
      return this.activePane?.activeTabId ?? null
    },
    /** Flat list of all tabs across all panes */
    allTabs(): TerminalTab[] {
      return this.panes.flatMap((p) => p.tabs)
    },
    runningAgentCount(): number {
      return this.allTabs.filter((t) => t.agentId && t.status === 'running').length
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
          const t = this.allTabs.find((x) => x.id === payload.id)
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

      // Ensure at least one pane exists
      if (this.panes.length === 0) {
        const paneId = generateId()
        this.panes.push({ id: paneId, tabs: [], activeTabId: null })
        this.activePaneId = paneId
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

      // Add to active pane (or first pane if no active)
      const targetPane =
        this.panes.find((p) => p.id === this.activePaneId) ?? this.panes[0]
      targetPane.tabs.push(tab)
      targetPane.activeTabId = id
      this.activePaneId = targetPane.id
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
          shell: shell === 'powershell' ? undefined : shell,
          command: opts.command,
          cwd: opts.cwd
        })
        .catch((err) => {
          console.error('[terminal] spawn failed:', err)
          const t = this.allTabs.find((x) => x.id === id)
          if (t) {
            t.status = 'exited'
            t.exitCode = -1
          }
        })

      return id
    },

    closeTab(id: string): void {
      // Find the pane containing this tab
      const pane = this.panes.find((p) => p.tabs.some((t) => t.id === id))
      if (!pane) return

      const idx = pane.tabs.findIndex((t) => t.id === id)
      if (idx === -1) return

      window.api.terminalKill({ id })
      pane.tabs.splice(idx, 1)

      if (pane.activeTabId === id) {
        const last = pane.tabs[pane.tabs.length - 1] ?? null
        pane.activeTabId = last ? last.id : null
      }

      // Remove empty pane
      if (pane.tabs.length === 0) {
        const paneIdx = this.panes.findIndex((p) => p.id === pane.id)
        if (paneIdx !== -1) this.panes.splice(paneIdx, 1)
        if (this.activePaneId === pane.id) {
          const lastPane = this.panes[this.panes.length - 1] ?? null
          this.activePaneId = lastPane ? lastPane.id : null
        }
      }
    },

    setActive(id: string): void {
      const pane = this.panes.find((p) => p.tabs.some((t) => t.id === id))
      if (pane) {
        pane.activeTabId = id
        this.activePaneId = pane.id
      }
    },

    setActivePane(paneId: string): void {
      if (this.panes.some((p) => p.id === paneId)) {
        this.activePaneId = paneId
      }
    },

    addPane(): void {
      if (this.panes.length >= 3) return
      const paneId = generateId()
      this.panes.push({ id: paneId, tabs: [], activeTabId: null })
      this.activePaneId = paneId
    },

    closePane(paneId: string): void {
      const pane = this.panes.find((p) => p.id === paneId)
      if (!pane) return

      // Kill all running tabs in the pane
      for (const tab of pane.tabs) {
        if (tab.status === 'running') {
          window.api.terminalKill({ id: tab.id })
        }
      }

      const paneIdx = this.panes.findIndex((p) => p.id === paneId)
      if (paneIdx !== -1) this.panes.splice(paneIdx, 1)

      if (this.activePaneId === paneId) {
        const lastPane = this.panes[this.panes.length - 1] ?? null
        this.activePaneId = lastPane ? lastPane.id : null
      }
    },

    killAll(): void {
      for (const pane of this.panes) {
        for (const tab of pane.tabs) {
          if (tab.status === 'running') {
            window.api.terminalKill({ id: tab.id })
          }
        }
      }
      this.panes = []
      this.activePaneId = null
    },

    appendOutput(id: string, data: string): void {
      const tab = this.allTabs.find((t) => t.id === id)
      if (tab) {
        tab.outputBuffer = (tab.outputBuffer ?? '') + data
      }
    }
  }
})
