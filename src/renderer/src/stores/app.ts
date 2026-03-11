import { defineStore } from 'pinia'

interface Project {
  path: string
  name: string
}

export const useAppStore = defineStore('app', {
  state: () => ({
    currentProject: null as Project | null,
    isFileExplorerOpen: false,
    isTerminalPanelOpen: false,
  }),
  actions: {
    openProject(project: Project) {
      this.currentProject = project
      this.isFileExplorerOpen = true
    },
    closeProject() {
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
  },
})
