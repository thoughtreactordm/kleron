import type { PanelDef } from '@shared/panels'
import ChatPanel from '@renderer/components/panels/ChatPanel.vue'
import TerminalPanel from '@renderer/components/panels/TerminalPanel.vue'
import TimelinePanel from '@renderer/components/panels/TimelinePanel.vue'
import FileExplorerPanel from '@renderer/components/panels/FileExplorerPanel.vue'
import GitPanel from '@renderer/components/panels/GitPanel.vue'
import MarkdownPanel from '@renderer/components/panels/MarkdownPanel.vue'
import WellbeingPanel from '@renderer/components/panels/WellbeingPanel.vue'
import SettingsPanel from '@renderer/components/panels/SettingsPanel.vue'

export const PANEL_REGISTRY: PanelDef[] = [
  {
    id: 'chat',
    title: 'Chat',
    icon: 'i-lucide-message-square',
    component: ChatPanel,
    defaultSlot: 'center',
    singleton: true,
    closeable: false
  },
  {
    id: 'terminal',
    title: 'Terminal',
    icon: 'i-lucide-terminal',
    component: TerminalPanel,
    defaultSlot: 'bottom'
  },
  {
    id: 'timeline',
    title: 'Timeline',
    icon: 'i-lucide-activity',
    component: TimelinePanel,
    defaultSlot: 'right'
  },
  {
    id: 'explorer',
    title: 'Explorer',
    icon: 'i-lucide-folder-tree',
    component: FileExplorerPanel,
    defaultSlot: 'left'
  },
  {
    id: 'git',
    title: 'Git',
    icon: 'i-lucide-git-branch',
    component: GitPanel,
    defaultSlot: 'right'
  },
  {
    id: 'markdown',
    title: 'Markdown',
    icon: 'i-lucide-file-text',
    component: MarkdownPanel,
    defaultSlot: 'right'
  },
  {
    id: 'wellbeing',
    title: 'Wellbeing',
    icon: 'i-lucide-heart-pulse',
    component: WellbeingPanel,
    defaultSlot: 'right'
  },
  {
    id: 'settings',
    title: 'Settings',
    icon: 'i-lucide-settings',
    component: SettingsPanel,
    defaultSlot: 'right',
    singleton: true
  }
]
