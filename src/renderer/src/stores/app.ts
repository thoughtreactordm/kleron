import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Project, RecentProject } from '../types'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export const useAppStore = defineStore('app', () => {
  const currentProject = ref<Project | null>(null)
  const isFileExplorerOpen = ref(false)
  const isTerminalPanelOpen = ref(false)
  const isAgentsPanelOpen = ref(false)
  const terminalFullscreen = ref(false)
  const terminalPanelHeight = ref(280)
  const fileExplorerWidth = ref(260)
  const agentsPanelWidth = ref(320)

  async function openProject(project: Project): Promise<void> {
    const lifecycle = useProjectLifecycle()

    // If switching projects, close the old one first
    if (currentProject.value) {
      await lifecycle.emitClose()
      await window.api.projectSetPath(null)
    }

    await window.api.projectSetPath(project.path)
    await window.api.storeSet('activeProject', project.path)
    const recent = (await window.api.storeGet('recentProjects')) as RecentProject[] | undefined
    const recentList = Array.isArray(recent) ? recent : []
    const updated: RecentProject[] = [
      {
        path: project.path,
        name: project.name,
        lastOpened: new Date().toISOString()
      },
      ...recentList.filter((r) => r.path !== project.path)
    ].slice(0, 10)
    await window.api.storeSet('recentProjects', updated)
    currentProject.value = project
    isFileExplorerOpen.value = true

    await lifecycle.emitOpen(project)
  }

  async function closeProject(): Promise<void> {
    const lifecycle = useProjectLifecycle()
    await lifecycle.emitClose()

    await window.api.projectSetPath(null)
    await window.api.storeSet('activeProject', null)
    currentProject.value = null
    isFileExplorerOpen.value = false
    isTerminalPanelOpen.value = false
    terminalFullscreen.value = false
  }

  function toggleFileExplorer(): void {
    isFileExplorerOpen.value = !isFileExplorerOpen.value
  }

  function toggleTerminalPanel(): void {
    if (isTerminalPanelOpen.value) {
      terminalFullscreen.value = false
    }
    isTerminalPanelOpen.value = !isTerminalPanelOpen.value
  }

  function toggleAgentsPanel(): void {
    isAgentsPanelOpen.value = !isAgentsPanelOpen.value
  }

  function toggleTerminalFullscreen(): void {
    terminalFullscreen.value = !terminalFullscreen.value
  }

  function setTerminalPanelHeight(height: number, maxHeight = 500): void {
    terminalPanelHeight.value = Math.max(120, Math.min(maxHeight, height))
  }

  function setFileExplorerWidth(width: number): void {
    fileExplorerWidth.value = Math.max(180, Math.min(480, width))
  }

  function setAgentsPanelWidth(width: number): void {
    agentsPanelWidth.value = Math.max(200, Math.min(600, width))
  }

  return {
    currentProject,
    isFileExplorerOpen,
    isTerminalPanelOpen,
    isAgentsPanelOpen,
    terminalFullscreen,
    terminalPanelHeight,
    fileExplorerWidth,
    agentsPanelWidth,
    openProject,
    closeProject,
    toggleFileExplorer,
    toggleTerminalPanel,
    toggleAgentsPanel,
    toggleTerminalFullscreen,
    setTerminalPanelHeight,
    setFileExplorerWidth,
    setAgentsPanelWidth
  }
})
