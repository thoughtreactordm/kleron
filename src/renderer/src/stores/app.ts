import { defineStore } from 'pinia'
import type { Project, RecentProject } from '../types'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'

export const useAppStore = defineStore('app', {
  state: () => ({
    currentProject: null as Project | null,
    isFileExplorerOpen: false,
    isTerminalPanelOpen: false,
    isTimelinePanelOpen: false,
    terminalFullscreen: false,
    terminalPanelHeight: 280,
    fileExplorerWidth: 260,
    timelinePanelWidth: 320
  }),
  actions: {
    async openProject(project: Project): Promise<void> {
      const lifecycle = useProjectLifecycle()

      // If switching projects, close the old one first
      if (this.currentProject) {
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
      this.currentProject = project
      this.isFileExplorerOpen = true

      await lifecycle.emitOpen(project)
    },
    async closeProject(): Promise<void> {
      const lifecycle = useProjectLifecycle()
      await lifecycle.emitClose()

      await window.api.projectSetPath(null)
      await window.api.storeSet('activeProject', null)
      this.currentProject = null
      this.isFileExplorerOpen = false
      this.isTerminalPanelOpen = false
      this.terminalFullscreen = false
    },
    toggleFileExplorer() {
      this.isFileExplorerOpen = !this.isFileExplorerOpen
    },
    toggleTerminalPanel() {
      if (this.isTerminalPanelOpen) {
        this.terminalFullscreen = false
      }
      this.isTerminalPanelOpen = !this.isTerminalPanelOpen
    },
    toggleTimelinePanel() {
      this.isTimelinePanelOpen = !this.isTimelinePanelOpen
    },
    toggleTerminalFullscreen() {
      this.terminalFullscreen = !this.terminalFullscreen
    },
    setTerminalPanelHeight(height: number, maxHeight = 500) {
      this.terminalPanelHeight = Math.max(120, Math.min(maxHeight, height))
    },
    setFileExplorerWidth(width: number) {
      this.fileExplorerWidth = Math.max(180, Math.min(480, width))
    },
    setTimelinePanelWidth(width: number) {
      this.timelinePanelWidth = Math.max(200, Math.min(600, width))
    }
  }
})
