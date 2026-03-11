import { defineStore } from 'pinia'
import type { TerminalTab } from '../types/terminal'

const isWin = typeof window !== 'undefined' && navigator.platform.toLowerCase().includes('win')

let exitListenerUnsub: (() => void) | null = null

function generateId(): string {
  return crypto.randomUUID()
}

function defaultShell(): 'powershell' | 'bash' {
  return isWin ? 'powershell' : 'bash'
}

export const useTerminalStore = defineStore('terminal', {
  state: () => ({
    tabs: [] as TerminalTab[],
    activeTabId: null as string | null
  }),

  getters: {
    activeTab(state): TerminalTab | null {
      if (!state.activeTabId) return null
      return state.tabs.find((t) => t.id === state.activeTabId) ?? null
    }
  },

  actions: {
    openTab(opts: { shell?: 'powershell' | 'bash'; cwd: string; agentId?: string }): string {
      const store = this
      if (!exitListenerUnsub) {
        exitListenerUnsub = window.api.terminal.onExit((payload) => {
          const t = store.tabs.find((x) => x.id === payload.id)
          if (t) {
            t.status = 'exited'
            t.exitCode = payload.exitCode
          }
        })
      }

      const shell = opts.shell ?? defaultShell()
      const id = generateId()
      const title = shell === 'powershell' ? 'PowerShell' : 'Bash'

      const tab: TerminalTab = {
        id,
        title,
        shell,
        cwd: opts.cwd,
        agentId: opts.agentId,
        status: 'running'
      }

      this.tabs.push(tab)
      this.activeTabId = id

      window.api.terminal
        .spawn({
          id,
          // Let main process resolve the actual shell binary (pwsh → powershell.exe fallback)
          shell: shell === 'powershell' ? undefined : shell,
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

      window.api.terminal.kill({ id })
      this.tabs.splice(idx, 1)

      if (this.activeTabId === id) {
        const next = this.tabs[idx] ?? this.tabs[idx - 1] ?? null
        this.activeTabId = next ? next.id : null
      }
    },

    setActive(id: string): void {
      if (this.tabs.some((t) => t.id === id)) {
        this.activeTabId = id
      }
    }
  }
})
