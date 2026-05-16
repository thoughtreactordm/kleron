export interface RecentProject {
  path: string // absolute path
  name: string // directory basename
  lastOpened: string // ISO-8601
}

export interface EditorSettings {
  fontFamily: string // default: 'Menlo, Monaco, Courier New, monospace'
  fontSize: number // default: 14
  theme: 'vs' | 'vs-dark' | 'hc-black' // default: 'vs-dark'
}

export interface AppSettings {
  reopenLastProject: boolean // default: true
  editor: EditorSettings
}

export interface AppStore {
  recentProjects: RecentProject[] // max 10, most recent first
  activeProject: string | null // absolute path of last open project
  settings: AppSettings
}

export const ALLOWED_STORE_KEYS = new Set([
  'recentProjects',
  'activeProject',
  'insights.savedViews',
  'chat.lastConversationId'
])

export const ALLOWED_STORE_KEY_PREFIXES = ['timeline_', 'wellbeing_']

export const defaults: AppStore = {
  recentProjects: [],
  activeProject: null,
  settings: {
    reopenLastProject: true,
    editor: {
      fontFamily: 'Menlo, Monaco, Courier New, monospace',
      fontSize: 14,
      theme: 'vs-dark'
    }
  }
}
