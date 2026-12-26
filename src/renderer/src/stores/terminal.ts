import { isMac, isWindows } from '@shared/platform'
import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { useOllama } from '../composables/useOllama'
import type { TerminalTab, TerminalPane, TerminalGroup } from '../types/terminal'
import type { TerminalShellId, TerminalShellInfo } from '@shared/terminalShell'
import { useWorktreesStore } from './worktrees'
import { useSettingsStore } from './settings'
import { useAppStore } from './app'
import { useWorkspaceStore } from './workspace'
import { handleAgentTerminalExit } from '../reviewBridgeHandler'
import { parseTabTitle, stripAnsi } from '../utils/terminalTitleParser'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { spaceSlots, type SlotKey } from '../composables/spaceScope'
import type { SpaceId } from '@shared/spaces'
import { copyCommandAction, notifyError, type NotifyErrorAction } from '../utils/notifyError'
import { openSettingsAt } from '../composables/openSettingsAt'

/** Id of the primary terminal group — mirrors the preset-built `terminal` Dockview panel. */
export const PRIMARY_TERMINAL_GROUP_ID = 'terminal'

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

  const id = isWindows() ? 'powershell' : isMac() ? 'zsh' : 'bash'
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

export const useTerminalStore = defineStore('terminal', () => {
  // Each live space keeps its own terminal groups (WS35-11): a group's id
  // mirrors a Dockview panel id, and every space's layout has its own
  // `terminal` panel. `groups` / `activeGroupId` are the shown space's. Their
  // PTYs keep running while the space is hidden, and output keeps landing in
  // their tabs; only the space's close kills them.
  const slots = spaceSlots(() => ({
    groups: [] as TerminalGroup[],
    activeGroupId: null as string | null
  }))
  const groups = slots.field('groups')
  const activeGroupId = slots.field('activeGroupId')
  const shells = ref<TerminalShellInfo[]>([])
  const pendingFocusTabId = ref<string | null>(null)
  const _pendingRemoteControlUrl = ref<string | null>(null)

  // ── Group helpers ───────────────────────────────────────────────────────
  function getGroup(id: string): TerminalGroup | undefined {
    return groups.value.find((g) => g.id === id)
  }

  /**
   * Get-or-create a group by id (its id mirrors the Dockview panel id). Always
   * returns the reactive proxy (re-read via getGroup after push) — mutating the
   * raw pushed object would bypass Vue's reactivity.
   */
  function ensureGroup(id: string): TerminalGroup {
    let group = getGroup(id)
    if (!group) {
      groups.value.push({ id, panes: [], activePaneId: null })
      group = getGroup(id)!
    }
    return group
  }

  /** The group holding a tab, in whichever space it is. */
  function findGroupOfTab(tabId: string): TerminalGroup | undefined {
    for (const [, slot] of slots.each()) {
      const group = slot.groups.find((g) => g.panes.some((p) => p.tabs.some((t) => t.id === tabId)))
      if (group) return group
    }
    return undefined
  }

  /** Every space's tabs, shown or not: what output and exits are routed by. */
  function everyTab(): TerminalTab[] {
    const tabs: TerminalTab[] = []
    for (const [, slot] of slots.each()) {
      for (const g of slot.groups) for (const p of g.panes) tabs.push(...p.tabs)
    }
    return tabs
  }

  function findTab(tabId: string): TerminalTab | undefined {
    return everyTab().find((t) => t.id === tabId)
  }

  /** A space's tabs, shown or not (`allTabs` is the shown space's). */
  function tabsFor(spaceId: SlotKey): TerminalTab[] {
    return (slots.peek(spaceId)?.groups ?? []).flatMap((g) => g.panes.flatMap((p) => p.tabs))
  }

  /**
   * Drop empty panes from a group and repair its active pane. Returns true when
   * the group has no panes left — callers use this to auto-close non-primary
   * Dockview panels (the primary group keeps its empty-state placeholder).
   */
  function pruneEmpty(group: TerminalGroup): boolean {
    group.panes = group.panes.filter((p) => p.tabs.length > 0)
    if (!group.panes.some((p) => p.id === group.activePaneId)) {
      const last = group.panes[group.panes.length - 1] ?? null
      group.activePaneId = last ? last.id : null
    }
    return group.panes.length === 0
  }

  // ── Active-state computeds ──────────────────────────────────────────────
  const activeGroup = computed<TerminalGroup | null>(() => {
    if (!activeGroupId.value) return null
    return getGroup(activeGroupId.value) ?? null
  })

  const activePane = computed<TerminalPane | null>(() => {
    const group = activeGroup.value
    if (!group || !group.activePaneId) return null
    return group.panes.find((p) => p.id === group.activePaneId) ?? null
  })

  const activeTab = computed<TerminalTab | null>(() => {
    const pane = activePane.value
    if (!pane || !pane.activeTabId) return null
    return pane.tabs.find((t) => t.id === pane.activeTabId) ?? null
  })

  /** Compat getter — returns active pane's activeTabId */
  const activeTabId = computed<string | null>(() => activePane.value?.activeTabId ?? null)

  /** Flat list of all tabs across every group/pane */
  const allTabs = computed<TerminalTab[]>(() =>
    groups.value.flatMap((g) => g.panes.flatMap((p) => p.tabs))
  )

  const runningAgentCount = computed<number>(
    () => allTabs.value.filter((t) => t.agentId && t.status === 'running').length
  )

  function openTab(opts: {
    shell?: TerminalShellId
    cwd: string
    agentId?: string
    agentBrand?: string
    command?: string
    stdinData?: string
    /** Extra env vars merged into the spawn env (e.g. Kleron MCP bearer token). */
    env?: Record<string, string>
    baselineSha?: string
    untrackedBaseline?: string[]
    executionMode?: 'auto' | 'confirm'
    worktreeId?: string
    userMsgId?: string
    /** Target terminal group. Defaults to the active group, else the primary group. */
    groupId?: string
    /**
     * Create the tab without spawning its PTY (WS19-14). The tab opens in a
     * `pending` state so its cwd stays retargetable until `startTab` is called
     * on first use. Only honoured for plain shells — a tab carrying a command,
     * stdin, or an agent always spawns immediately.
     */
    pending?: boolean
  }): string {
    if (!exitListenerUnsub) {
      exitListenerUnsub = window.api.onTerminalExit((payload) => {
        const t = findTab(payload.id)
        if (t) {
          t.status = 'exited'
          t.exitCode = payload.exitCode
          const isAgent = !!t.agentId
          const exitCode = payload.exitCode ?? -1
          if (isAgent) {
            if (exitCode !== 0) {
              notifyError({
                title: 'Agent failed',
                description: `${t.agentId} exited with code ${exitCode}. Check the terminal for details.`
              })
            }
            // Update worktree status on agent exit
            if (t.worktreeId) {
              const worktreesStore = useWorktreesStore()
              worktreesStore.updateStatus(t.worktreeId, exitCode === 0 ? 'done' : 'error')
            }
            handleAgentTerminalExit(payload.id)
            // Auto-dispose agent tabs after review bridge has had time to process
            setTimeout(() => closeTab(t.id), 2000)
          }
        }
      })
    }

    // Resolve the target group, creating it if needed
    const groupId = opts.groupId ?? activeGroupId.value ?? PRIMARY_TERMINAL_GROUP_ID
    const group = ensureGroup(groupId)
    activeGroupId.value = group.id

    // Ensure at least one pane exists in the group
    if (group.panes.length === 0) {
      const paneId = generateId()
      group.panes.push({ id: paneId, tabs: [], activeTabId: null })
      group.activePaneId = paneId
    }

    const settingsStore = useSettingsStore()
    const shellSetting = opts.shell ?? settingsStore.get('terminal.defaultShell')
    const shellInfo = resolveShellInfo(shellSetting)
    const id = generateId()
    const title = shellInfo.label

    // A pending tab defers its PTY so the cwd stays editable (WS19-14); only
    // plain shells qualify — anything scripted (command/stdin/agent) spawns now.
    const isPending = opts.pending === true && !opts.command && !opts.stdinData && !opts.agentId

    const tab: TerminalTab = {
      id,
      title,
      shell: shellInfo.id,
      shellLabel: shellInfo.label,
      shellPath: shellInfo.path,
      shellDialect: shellInfo.dialect,
      cwd: opts.cwd,
      agentId: opts.agentId,
      status: isPending ? 'pending' : 'running',
      baselineSha: opts.baselineSha,
      untrackedBaseline: opts.untrackedBaseline,
      executionMode: opts.executionMode,
      outputBuffer: '',
      command: opts.command,
      worktreeId: opts.worktreeId,
      userMsgId: opts.userMsgId
    }

    // Add to the group's active pane (or its first pane)
    const targetPane = group.panes.find((p) => p.id === group.activePaneId) ?? group.panes[0]
    targetPane.tabs.push(tab)
    targetPane.activeTabId = id
    group.activePaneId = targetPane.id
    pendingFocusTabId.value = id

    if (shells.value.length === 0) {
      void loadShells().then(() => {
        const currentTab = findTab(id)
        if (!currentTab || currentTab.manualTitle) return
        const updatedShellInfo = resolveShellInfo(shellSetting)
        currentTab.shell = updatedShellInfo.id
        currentTab.shellLabel = updatedShellInfo.label
        currentTab.shellPath = updatedShellInfo.path
        currentTab.shellDialect = updatedShellInfo.dialect
        currentTab.title = updatedShellInfo.label
      })
    }

    // Pending tabs hold their PTY until startTab() runs on first use.
    if (isPending) return id

    void spawnTab(id, {
      id,
      shell: shellSetting === 'auto' ? undefined : shellSetting,
      command: opts.command,
      stdinData: opts.stdinData,
      cwd: opts.cwd,
      env: opts.env,
      agentId: opts.agentId,
      agentBrand: opts.agentBrand,
      headless: opts.executionMode === 'auto' && !!opts.agentId
    })

    return id
  }

  /**
   * Show a check run's log in a read-only tab (WS43-11, K27), or focus the one
   * already showing it. No PTY: the tab reads the log from main.
   */
  function openLogTab(opts: { title: string; cwd: string; pmRoot: string; runId: string }): string {
    const open = allTabs.value.find((t) => t.log?.runId === opts.runId)
    if (open) {
      setActive(open.id)
      pendingFocusTabId.value = open.id
      return open.id
    }
    const group = ensureGroup(activeGroupId.value ?? PRIMARY_TERMINAL_GROUP_ID)
    activeGroupId.value = group.id
    if (group.panes.length === 0) {
      const paneId = generateId()
      group.panes.push({ id: paneId, tabs: [], activeTabId: null })
      group.activePaneId = paneId
    }
    const shellInfo = resolveShellInfo()
    const id = generateId()
    const pane = group.panes.find((p) => p.id === group.activePaneId) ?? group.panes[0]
    pane.tabs.push({
      id,
      title: opts.title,
      manualTitle: opts.title,
      shell: shellInfo.id,
      shellLabel: shellInfo.label,
      shellPath: shellInfo.path,
      shellDialect: shellInfo.dialect,
      cwd: opts.cwd,
      status: 'exited',
      log: { pmRoot: opts.pmRoot, runId: opts.runId }
    })
    pane.activeTabId = id
    group.activePaneId = pane.id
    pendingFocusTabId.value = id
    return id
  }

  type SpawnRequest = Parameters<typeof window.api.terminalSpawn>[0]

  /**
   * Spawn a tab's PTY. A failure marks the tab exited and reports it with Retry
   * (same tab, same request), Copy command when the tab runs one, and Open
   * settings for the shell setting.
   */
  function spawnTab(tabId: string, request: SpawnRequest): Promise<void> {
    return window.api.terminalSpawn(request).then(
      () => undefined,
      (err: unknown) => {
        const t = findTab(tabId)
        if (!t) return
        t.status = 'exited'
        t.exitCode = -1
        const actions: NotifyErrorAction[] = [
          {
            label: 'Retry',
            icon: 'i-tabler-rotate',
            onClick: () => {
              const retry = findTab(tabId)
              if (!retry || retry.status === 'running') return
              retry.status = 'running'
              retry.exitCode = undefined
              return spawnTab(tabId, request)
            }
          }
        ]
        if (request.command) actions.push(copyCommandAction(request.command))
        actions.push({
          label: 'Open settings',
          icon: 'i-tabler-settings',
          onClick: () => openSettingsAt({ query: 'terminal.defaultShell' })
        })
        notifyError({
          title: `Couldn't start ${t.agentId ?? t.shellLabel ?? 'the terminal'}`,
          error: err,
          icon: 'i-tabler-terminal-2',
          actions
        })
      }
    )
  }

  /**
   * Resolve where a new user terminal opens (WS19-14). Honours
   * `terminal.defaultCwd`: the active repo (Picker target) or the PM root
   * (opened project). Both fall back to each other, then to '' (home).
   */
  function resolveNewTerminalCwd(): string {
    const pmRoot = useAppStore().currentProject?.path ?? ''
    if (useSettingsStore().get('terminal.defaultCwd') === 'pmRoot') {
      return pmRoot || useWorkspaceStore().activeRepoPath || ''
    }
    return useWorkspaceStore().activeRepoPath ?? pmRoot
  }

  /** Retarget a pending tab's cwd before its shell starts. No-op once running. */
  function setTabCwd(tabId: string, cwd: string): void {
    const tab = findTab(tabId)
    if (!tab || tab.status !== 'pending') return
    tab.cwd = cwd
  }

  /**
   * Spawn a pending tab's PTY, pinning its cwd (WS19-14). Idempotent — a tab
   * that already started (or exited) is left alone.
   */
  function startTab(tabId: string): void {
    const tab = findTab(tabId)
    if (!tab || tab.status !== 'pending') return
    tab.status = 'running'
    pendingFocusTabId.value = tab.id
    void spawnTab(tab.id, { id: tab.id, shell: tab.shell, cwd: tab.cwd })
  }

  async function loadShells(): Promise<TerminalShellInfo[]> {
    try {
      const result = await window.api.terminalListShells()
      shells.value = result
      return result
    } catch (err) {
      console.warn('[terminal] shell discovery failed:', err)
      return shells.value
    }
  }

  function resolveShellInfo(requested?: TerminalShellId): TerminalShellInfo {
    const setting = requested ?? 'auto'
    if (setting !== 'auto') {
      return shells.value.find((shell) => shell.id === setting) ?? fallbackShellInfo(setting)
    }
    return shells.value.find((shell) => shell.default) ?? shells.value[0] ?? fallbackShellInfo()
  }

  function closeTab(id: string): void {
    const group = findGroupOfTab(id)
    if (!group) return
    const pane = group.panes.find((p) => p.tabs.some((t) => t.id === id))
    if (!pane) return

    const idx = pane.tabs.findIndex((t) => t.id === id)
    if (idx === -1) return

    // A pending tab never spawned a PTY, and a log tab has none — nothing to kill.
    if (pane.tabs[idx].status !== 'pending' && !pane.tabs[idx].log) {
      window.api.terminalKill({ id })
    }
    pane.tabs.splice(idx, 1)

    if (pane.activeTabId === id) {
      const last = pane.tabs[pane.tabs.length - 1] ?? null
      pane.activeTabId = last ? last.id : null
    }

    // Drop the pane if it's now empty (and repair the group's active pane)
    pruneEmpty(group)
  }

  function setActive(id: string): void {
    const group = findGroupOfTab(id)
    if (!group) return
    const pane = group.panes.find((p) => p.tabs.some((t) => t.id === id))
    if (pane) {
      pane.activeTabId = id
      group.activePaneId = pane.id
      activeGroupId.value = group.id
    }
  }

  function setActivePane(groupId: string, paneId: string): void {
    const group = getGroup(groupId)
    if (group && group.panes.some((p) => p.id === paneId)) {
      group.activePaneId = paneId
      activeGroupId.value = groupId
    }
  }

  function setActiveGroup(id: string): void {
    const group = getGroup(id)
    if (!group) return
    group.putAway = false
    activeGroupId.value = id
  }

  /** The group's panel left with its layout. New tabs must not open in it, unseen. */
  function putAwayGroup(id: string): void {
    const group = getGroup(id)
    if (group) group.putAway = true
    if (activeGroupId.value === id) activeGroupId.value = null
  }

  function addPane(groupId: string): void {
    const group = ensureGroup(groupId)
    if (group.panes.length >= 3) return
    const paneId = generateId()
    group.panes.push({ id: paneId, tabs: [], activeTabId: null })
    group.activePaneId = paneId
    activeGroupId.value = groupId
  }

  function closePane(groupId: string, paneId: string): void {
    const group = getGroup(groupId)
    if (!group) return
    const pane = group.panes.find((p) => p.id === paneId)
    if (!pane) return

    // Kill all running tabs in the pane
    for (const tab of pane.tabs) {
      if (tab.status === 'running') {
        window.api.terminalKill({ id: tab.id })
      }
    }

    const paneIdx = group.panes.findIndex((p) => p.id === paneId)
    if (paneIdx !== -1) group.panes.splice(paneIdx, 1)

    if (group.activePaneId === paneId) {
      const lastPane = group.panes[group.panes.length - 1] ?? null
      group.activePaneId = lastPane ? lastPane.id : null
    }
  }

  /** Kill all of a group's PTYs and remove it. Triggered when its Dockview panel closes. */
  function removeGroup(id: string): void {
    const group = getGroup(id)
    if (!group) return
    for (const pane of group.panes) {
      for (const tab of pane.tabs) {
        if (tab.status === 'running') {
          window.api.terminalKill({ id: tab.id })
        }
      }
    }
    const idx = groups.value.findIndex((g) => g.id === id)
    if (idx !== -1) groups.value.splice(idx, 1)
    if (activeGroupId.value === id) {
      activeGroupId.value = groups.value.findLast((g) => !g.putAway)?.id ?? null
    }
  }

  /**
   * Relocate a tab into another group/pane WITHOUT killing its PTY. The tab
   * object (and its outputBuffer) is spliced across panes; the remounted
   * TerminalTab replays the buffer and re-subscribes by id. `toPaneId` may be
   * null to target the group's active/first pane (creating one if needed).
   */
  function moveTab(tabId: string, toGroupId: string, toPaneId: string | null): void {
    const fromGroup = findGroupOfTab(tabId)
    if (!fromGroup) return
    const fromPane = fromGroup.panes.find((p) => p.tabs.some((t) => t.id === tabId))
    if (!fromPane) return
    const idx = fromPane.tabs.findIndex((t) => t.id === tabId)
    if (idx === -1) return

    const toGroup = ensureGroup(toGroupId)
    let toPane =
      (toPaneId ? toGroup.panes.find((p) => p.id === toPaneId) : undefined) ??
      toGroup.panes.find((p) => p.id === toGroup.activePaneId) ??
      toGroup.panes[0]
    if (!toPane) {
      const paneId = generateId()
      toGroup.panes.push({ id: paneId, tabs: [], activeTabId: null })
      toPane = toGroup.panes[toGroup.panes.length - 1]
    }

    // No-op if it would land in the same pane
    if (toPane.id === fromPane.id) return

    // Move the tab object — PTY stays alive (no terminalKill)
    const [tab] = fromPane.tabs.splice(idx, 1)
    toPane.tabs.push(tab)

    if (fromPane.activeTabId === tabId) {
      const last = fromPane.tabs[fromPane.tabs.length - 1] ?? null
      fromPane.activeTabId = last ? last.id : null
    }

    toPane.activeTabId = tabId
    toGroup.activePaneId = toPane.id
    activeGroupId.value = toGroup.id
    pendingFocusTabId.value = tabId

    // Drop the now-empty source pane (and signal empty source group for auto-close)
    pruneEmpty(fromGroup)
  }

  /** Kill a space's PTYs and drop its groups. Its close does this, never a switch. */
  function killSpace(spaceId: SpaceId): void {
    for (const tab of tabsFor(spaceId)) {
      if (tab.status === 'running') window.api.terminalKill({ id: tab.id })
      pendingOutput.delete(tab.id)
      const timer = ollamaTimers.get(tab.id)
      if (timer) clearTimeout(timer)
      ollamaTimers.delete(tab.id)
    }
    slots.drop(spaceId)
  }

  /**
   * Queue output data for batched flush. Avoids per-chunk reactive updates
   * and expensive allTabs lookups on high-throughput terminals.
   */
  function appendOutput(id: string, data: string): void {
    const existing = pendingOutput.get(id)
    pendingOutput.set(id, existing ? existing + data : data)

    if (!outputFlushTimer) {
      outputFlushTimer = setTimeout(() => {
        outputFlushTimer = null
        _flushOutput()
      }, OUTPUT_FLUSH_INTERVAL)
    }
  }

  /** Commit all pending output chunks to their respective tabs. */
  function _flushOutput(): void {
    const tabs = new Map(everyTab().map((t) => [t.id, t]))
    for (const [id, data] of pendingOutput) {
      const tab = tabs.get(id)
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
                const currentTab = findTab(id)
                if (!currentTab || currentTab.manualTitle) return
                if (currentTab.title !== currentTab.shellLabel) return
                try {
                  const sample = stripAnsi((currentTab.outputBuffer ?? '').slice(-3000))
                  const prompt = `Based on this terminal output, generate a 2-4 word descriptive label for what this terminal session is doing. Output ONLY the label, no explanation.\n\nTerminal output:\n${sample}`
                  // The shared helper picks an installed model when the configured one is missing.
                  const result = await useOllama().generate(prompt, 'tabNaming')
                  const finalTab = findTab(id)
                  if (finalTab && !finalTab.manualTitle) {
                    finalTab.title = result.trim().slice(0, 40)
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
  }

  function setManualTitle(tabId: string, title: string): void {
    const tab = findTab(tabId)
    if (tab) {
      tab.manualTitle = title
      tab.title = title
      const timer = ollamaTimers.get(tabId)
      if (timer) {
        clearTimeout(timer)
        ollamaTimers.delete(tabId)
      }
    }
  }

  function setRemoteControlUrl(tabId: string, url: string): void {
    const tab = findTab(tabId)
    if (tab) tab.remoteControlUrl = url
  }

  /** Request showing the remote-control QR modal for a given URL. Consumed by App.vue. */
  function requestShowRemoteControl(url: string): void {
    _pendingRemoteControlUrl.value = url
  }

  function consumeRemoteControlRequest(): string | null {
    const url = _pendingRemoteControlUrl.value
    _pendingRemoteControlUrl.value = null
    return url
  }

  return {
    groups,
    shells,
    activeGroupId,
    pendingFocusTabId,
    _pendingRemoteControlUrl,
    getGroup,
    ensureGroup,
    activeGroup,
    activePane,
    activeTab,
    activeTabId,
    allTabs,
    tabsFor,
    findTab,
    runningAgentCount,
    openTab,
    openLogTab,
    startTab,
    setTabCwd,
    resolveNewTerminalCwd,
    loadShells,
    resolveShellInfo,
    closeTab,
    setActive,
    setActivePane,
    setActiveGroup,
    putAwayGroup,
    addPane,
    closePane,
    removeGroup,
    moveTab,
    killSpace,
    appendOutput,
    _flushOutput,
    setManualTitle,
    setRemoteControlUrl,
    requestShowRemoteControl,
    consumeRemoteControlRequest
  }
})

// A switch keeps every terminal running (H2); a space's close ends its own.
useProjectLifecycle().onSpaceClose((spaceId) => {
  useTerminalStore().killSpace(spaceId)
})
