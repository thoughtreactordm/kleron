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
}

export const PANEL_METADATA: Record<string, PanelMeta> = {
  chat: {
    id: 'chat',
    title: 'Chat',
    icon: 'i-lucide-message-square',
    defaultSlot: 'center',
    singleton: true,
    closeable: false
  },
  explorer: {
    id: 'explorer',
    title: 'Explorer',
    icon: 'i-lucide-folder-tree',
    defaultSlot: 'left'
  },
  terminal: { id: 'terminal', title: 'Terminal', icon: 'i-lucide-terminal', defaultSlot: 'bottom' },
  timeline: { id: 'timeline', title: 'Timeline', icon: 'i-lucide-activity', defaultSlot: 'right' },
  agents: { id: 'agents', title: 'Agents', icon: 'i-lucide-bot', defaultSlot: 'right' },
  git: { id: 'git', title: 'Git', icon: 'i-lucide-git-branch', defaultSlot: 'right' },
  markdown: { id: 'markdown', title: 'Markdown', icon: 'i-lucide-file-text', defaultSlot: 'right' },
  editor: { id: 'editor', title: 'Editor', icon: 'i-lucide-code', defaultSlot: 'right' },
  preview: { id: 'preview', title: 'Preview', icon: 'i-lucide-monitor', defaultSlot: 'right' },
  insights: { id: 'insights', title: 'Insights', icon: 'i-lucide-zap', defaultSlot: 'right' },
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
  }
}
