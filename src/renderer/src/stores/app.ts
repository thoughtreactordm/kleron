import { defineStore } from 'pinia'
import type { Project } from '../types'
import { useTerminalStore } from './terminal'

export const useAppStore = defineStore('app', {
  state: () => ({
    currentProject: null as Project | null,
    isFileExplorerOpen: false,
    isTerminalPanelOpen: false,
    terminalPanelHeight: 280
  }),
  actions: {
    openProject(project: Project) {
      this.currentProject = project
      this.isFileExplorerOpen = true
    },
    closeProject() {
      useTerminalStore().killAll()
      this.currentProject = null
      this.isFileExplorerOpen = false
      this.isTerminalPanelOpen = false
    },
    toggleFileExplorer() {
      this.isFileExplorerOpen = !this.isFileExplorerOpen
    },
    toggleTerminalPanel() {
      this.isTerminalPanelOpen = !this.isTerminalPanelOpen
    },
    setTerminalPanelHeight(height: number) {
      this.terminalPanelHeight = Math.max(120, Math.min(500, height))
    }
  }
})
