import type { Component } from 'vue'

export type PanelSlot = 'left' | 'right' | 'bottom' | 'center'

export interface PanelDef {
  id: string
  title: string
  icon: string
  component: Component
  defaultSlot: PanelSlot
  singleton?: boolean
  closeable?: boolean
}

/** Metadata-only panel descriptor — no Vue component reference. Safe to import from shared. */
export interface PanelMeta {
  id: string
  title: string
  icon: string
  defaultSlot: PanelSlot
  singleton?: boolean
  closeable?: boolean
  multiInstance?: boolean
  minWidth?: number
  minHeight?: number
}

export const PANEL_METADATA: Record<string, PanelMeta> = {
  chat: {
    id: 'chat',
    title: 'Chat',
    icon: 'i-lucide-message-square',
    defaultSlot: 'center',
    singleton: true,
    closeable: false,
    multiInstance: true,
    minWidth: 320,
    minHeight: 200
  },
  explorer: {
    id: 'explorer',
    title: 'Explorer',
    icon: 'i-lucide-folder-tree',
    defaultSlot: 'left',
    minWidth: 160
  },
  terminal: {
    id: 'terminal',
    title: 'Terminal',
    icon: 'i-lucide-terminal',
    defaultSlot: 'bottom',
    multiInstance: true,
    minHeight: 100
  },
  agents: {
    id: 'agents',
    title: 'Agents',
    icon: 'i-lucide-bot',
    defaultSlot: 'right',
    minWidth: 360
  },
  git: {
    id: 'git',
    title: 'Git',
    icon: 'i-lucide-git-branch',
    defaultSlot: 'right',
    minWidth: 200
  },
  markdown: {
    id: 'markdown',
    title: 'Markdown',
    icon: 'i-lucide-file-text',
    defaultSlot: 'right',
    minWidth: 240
  },
  wiki: {
    id: 'wiki',
    title: 'Wiki',
    icon: 'i-lucide-book-open-text',
    defaultSlot: 'right',
    multiInstance: true,
    minWidth: 320
  },
  editor: {
    id: 'editor',
    title: 'Editor',
    icon: 'i-lucide-code',
    defaultSlot: 'right',
    multiInstance: true,
    minWidth: 280
  },
  preview: {
    id: 'preview',
    title: 'Preview',
    icon: 'i-lucide-monitor',
    defaultSlot: 'right',
    minWidth: 280
  },
  media: {
    id: 'media',
    title: 'Media',
    icon: 'i-lucide-image',
    defaultSlot: 'right',
    multiInstance: true,
    minWidth: 280
  },
  artifact: {
    id: 'artifact',
    title: 'Artifact',
    icon: 'i-lucide-shapes',
    defaultSlot: 'right',
    multiInstance: true,
    minWidth: 320
  },
  insights: {
    id: 'insights',
    title: 'Insights',
    icon: 'i-lucide-zap',
    defaultSlot: 'right',
    minWidth: 200
  },
  wellbeing: {
    id: 'wellbeing',
    title: 'Wellbeing',
    icon: 'i-lucide-heart-pulse',
    defaultSlot: 'right'
  },
  settings: {
    id: 'settings',
    title: 'Settings',
    icon: 'i-lucide-settings',
    defaultSlot: 'right',
    singleton: true
  },
  kanban: {
    id: 'kanban',
    title: 'Kanban',
    icon: 'i-lucide-layout-dashboard',
    defaultSlot: 'right',
    singleton: true,
    minWidth: 480
  },
  professor: {
    id: 'professor',
    title: 'Professor',
    icon: 'i-lucide-graduation-cap',
    defaultSlot: 'right',
    singleton: true,
    minWidth: 360
  },
  ouro: {
    id: 'ouro',
    title: 'Ouro',
    icon: 'i-lucide-orbit',
    defaultSlot: 'right',
    singleton: true,
    minWidth: 420
  },
  // Temporary WS15-1 scratch harness for the CodeMirror foundation. Listing it
  // here is what surfaces it in the `+` menu and the command palette; both it
  // and `CodeMirrorLabPanel.vue` go away with the Monaco rip-out in WS15-10.
  cmLab: {
    id: 'cmLab',
    title: 'CM Lab',
    icon: 'i-lucide-flask-conical',
    defaultSlot: 'right',
    singleton: true,
    minWidth: 420
  }
}
