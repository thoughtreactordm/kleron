import { defineStore } from 'pinia'
import type { TerminalTab, TerminalPane } from '../types/terminal'
import type { TerminalShellId, TerminalShellInfo } from '@shared/terminalShell'
import { useTimelineStore } from './timeline'
import { useWorktreesStore } from './worktrees'
import { useSettingsStore } from './settings'
import { handleAgentTerminalExit } from '../reviewBridgeHandler'
import { parseTabTitle, stripAnsi } from '../utils/terminalTitleParser'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

const platform = typeof window !== 'undefined' ? window.api.platform : 'linux'
const isWin = platform === 'win32'
const isMac = platform === 'darwin'

let exitListenerUnsub: (() => void) | null = null
const ollamaTimers = new Map<string, ReturnType<typeof setTimeout>>()

// --- Output buffer constants ---
/** Max outputBuffer size per tab (512 KB). Tail is kept when exceeded. */
const MAX_OUTPUT_BUFFER = 512 * 1024
/** Stop running parseTabTitle after this many bytes of output (title is determined early). */
const TITLE_PARSE_CUTOFF = 8192
/** Pending output chunks batched before committing to the store. */
const pendingOutput = new Map<string, string>()
let outputFlushTimer: ReturnType<typeof setTimeout> | null = null
const OUTPUT_FLUSH_INTERVAL = 200

function generateId(): string {
  return crypto.randomUUID()
}

function fallbackShellInfo(requested?: TerminalShellId): TerminalShellInfo {
  if (requested && requested !== 'auto') {
    return {
      id: requested,
      label: getShellLabel(requested),
      path: requested,
      available: true,
      default: false,
      dialect:
        requested === 'powershell' || requested === 'pwsh'
          ? 'powershell'
          : requested === 'fish'
            ? 'fish'
            : 'posix'
    }
  }

  const id = isWin ? 'powershell' : isMac ? 'zsh' : 'bash'
  return {
    id,
    label: getShellLabel(id),
    path: id,
    available: true,
    default: true,
    dialect: id === 'powershell' ? 'powershell' : 'posix'
  }
}

function getShellLabel(shell: Exclude<TerminalShellId, 'auto'>): string {
  switch (shell) {
    case 'pwsh':
      return 'PowerShell 7'
    case 'powershell':
      return 'PowerShell'
    case 'zsh':
      return 'Zsh'
    case 'bash':
      return 'Bash'
    case 'fish':
      return 'Fish'
    case 'sh':
      return 'sh'
  }
}

export const useTerminalStore = defineStore('terminal', {
  state: () => ({
    panes: [] as TerminalPane[],
    shells: [] as TerminalShellInfo[],
    activePaneId: null as string | null,
    pendingFocusTabId: null as string | null,
    _pendingRemoteControlUrl: null as string | null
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
      shell?: TerminalShellId
      cwd: string
      agentId?: string
      agentBrand?: string
      command?: string
      stdinData?: string
      baselineSha?: string
      untrackedBaseline?: string[]
      executionMode?: 'auto' | 'confirm'
      worktreeId?: string
      userMsgId?: string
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
              // Update worktree status on agent exit
              if (t.worktreeId) {
                const worktreesStore = useWorktreesStore()
                worktreesStore.updateStatus(t.worktreeId, exitCode === 0 ? 'done' : 'error')
              }
              // Persist timeline run to electron-store
              timeline.persistCurrentRun(t.id, t.agentId!, t.worktreeId)
              handleAgentTerminalExit(payload.id)
              // Auto-dispose agent tabs after review bridge has had time to process
              setTimeout(() => this.closeTab(t.id), 2000)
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
      const shellSetting = opts.shell ?? settingsStore.get('terminal.defaultShell')
      const shellInfo = this.resolveShellInfo(shellSetting)
      const id = generateId()
      const title = shellInfo.label

      const tab: TerminalTab = {
        id,
        title,
        shell: shellInfo.id,
        shellLabel: shellInfo.label,
        shellPath: shellInfo.path,
        shellDialect: shellInfo.dialect,
        cwd: opts.cwd,
        agentId: opts.agentId,
        status: 'running',
        baselineSha: opts.baselineSha,
        untrackedBaseline: opts.untrackedBaseline,
        executionMode: opts.executionMode,
        outputBuffer: '',
        command: opts.command,
        worktreeId: opts.worktreeId,
        userMsgId: opts.userMsgId
      }

      // Add to active pane (or first pane if no active)
      const targetPane = this.panes.find((p) => p.id === this.activePaneId) ?? this.panes[0]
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

      if (this.shells.length === 0) {
        void this.loadShells().then(() => {
          const currentTab = this.allTabs.find((t) => t.id === id)
          if (!currentTab || currentTab.manualTitle) return
          const updatedShellInfo = this.resolveShellInfo(shellSetting)
          currentTab.shell = updatedShellInfo.id
          currentTab.shellLabel = updatedShellInfo.label
          currentTab.shellPath = updatedShellInfo.path
          currentTab.shellDialect = updatedShellInfo.dialect
          currentTab.title = updatedShellInfo.label
        })
      }

      window.api
        .terminalSpawn({
          id,
          shell: shellSetting === 'auto' ? undefined : shellSetting,
          command: opts.command,
          stdinData: opts.stdinData,
          cwd: opts.cwd,
          agentId: opts.agentId,
          agentBrand: opts.agentBrand,
          headless: opts.executionMode === 'auto' && !!opts.agentId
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

    async loadShells(): Promise<TerminalShellInfo[]> {
      try {
        const shells = await window.api.terminalListShells()
        this.shells = shells
        return shells
      } catch (err) {
        console.warn('[terminal] shell discovery failed:', err)
        return this.shells
      }
    },

    resolveShellInfo(requested?: TerminalShellId): TerminalShellInfo {
      const setting = requested ?? 'auto'
      if (setting !== 'auto') {
        return this.shells.find((shell) => shell.id === setting) ?? fallbackShellInfo(setting)
      }
      return this.shells.find((shell) => shell.default) ?? this.shells[0] ?? fallbackShellInfo()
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

    /**
     * Queue output data for batched flush. Avoids per-chunk reactive updates
     * and expensive allTabs lookups on high-throughput terminals.
     */
    appendOutput(id: string, data: string): void {
      const existing = pendingOutput.get(id)
      pendingOutput.set(id, existing ? existing + data : data)

      if (!outputFlushTimer) {
        outputFlushTimer = setTimeout(() => {
          outputFlushTimer = null
          this._flushOutput()
        }, OUTPUT_FLUSH_INTERVAL)
      }
    },

    /** Commit all pending output chunks to their respective tabs. */
    _flushOutput(): void {
      for (const [id, data] of pendingOutput) {
        const tab = this.allTabs.find((t) => t.id === id)
        if (!tab) continue

        let buf = (tab.outputBuffer ?? '') + data

        // Cap buffer size — keep the tail
        if (buf.length > MAX_OUTPUT_BUFFER) {
          buf = buf.slice(buf.length - MAX_OUTPUT_BUFFER)
        }
        tab.outputBuffer = buf

        // Heuristic title parsing — skip if user has manually renamed or past cutoff
        if (!tab.manualTitle && buf.length <= TITLE_PARSE_CUTOFF) {
          const parsed = parseTabTitle(buf)
          if (parsed && parsed !== tab.title) {
            tab.title = parsed
            const existing = ollamaTimers.get(id)
            if (existing) {
              clearTimeout(existing)
              ollamaTimers.delete(id)
            }
          } else if (!parsed) {
            // No heuristic match — schedule or reset Ollama fallback at 15s
            const defaultTitle = tab.shellLabel
            if (tab.title === defaultTitle) {
              const existing = ollamaTimers.get(id)
              if (existing) clearTimeout(existing)
              ollamaTimers.set(
                id,
                setTimeout(async () => {
                  ollamaTimers.delete(id)
                  const currentTab = this.allTabs.find((t) => t.id === id)
                  if (!currentTab || currentTab.manualTitle) return
                  if (currentTab.title !== currentTab.shellLabel) return
                  try {
                    const settingsStore = useSettingsStore()
                    const overrides = settingsStore.get('ollama.models') as Record<string, string>
                    const model =
                      overrides?.tabNaming ||
                      (settingsStore.get('ollama.model') as string) ||
                      'llama3.2'
                    const sample = stripAnsi((currentTab.outputBuffer ?? '').slice(-3000))
                    const prompt = `Based on this terminal output, generate a 2-4 word descriptive label for what this terminal session is doing. Output ONLY the label, no explanation.\n\nTerminal output:\n${sample}`
                    const res = await window.api.ollamaGenerate(prompt, model)
                    if (!res.ok) return
                    const finalTab = this.allTabs.find((t) => t.id === id)
                    if (finalTab && !finalTab.manualTitle) {
                      finalTab.title = res.result.trim().slice(0, 40)
                    }
                  } catch {
                    // Ollama not available — keep default title
                  }
                }, 15000)
              )
            }
          }
        }
      }
      pendingOutput.clear()
    },

    setManualTitle(tabId: string, title: string): void {
      const tab = this.allTabs.find((t) => t.id === tabId)
      if (tab) {
        tab.manualTitle = title
        tab.title = title
        const timer = ollamaTimers.get(tabId)
        if (timer) {
          clearTimeout(timer)
          ollamaTimers.delete(tabId)
        }
      }
    },

    setRemoteControlUrl(tabId: string, url: string): void {
      const tab = this.allTabs.find((t) => t.id === tabId)
      if (tab) tab.remoteControlUrl = url
    },

    /** Request showing the remote-control QR modal for a given URL. Consumed by App.vue. */
    requestShowRemoteControl(url: string): void {
      this._pendingRemoteControlUrl = url
    },

    consumeRemoteControlRequest(): string | null {
      const url = this._pendingRemoteControlUrl
      this._pendingRemoteControlUrl = null
      return url
    }
  }
})

// Register project lifecycle cleanup
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  const store = useTerminalStore()
  store.killAll()
})
