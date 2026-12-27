/**
 * Command registry — shared type definitions and static seed data.
 *
 * The seed is derived from the menu schema so every menu action is also
 * reachable via the command palette. Actions are intentionally absent here
 * (shared code has no access to renderer APIs); `useCommandRegistry` fills
 * them in at runtime.
 */

import { menuSchema, isPaletteCommandAction, type MenuOwnedActionId } from './menuSchema'
import { PANEL_METADATA } from './panels'
import { EXPERIENCE_MODE_COPY, MODE_ORDER, type ExperienceMode } from './settings/modes'
import { HUB_BACKDROP_STYLES, type HubBackdropStyle } from './settings/types'
import type { ShortcutAction } from './shortcuts'
import { PANEL_SPACINGS, type PanelSpacing } from './theme/spacing'
import { BUILT_IN_THEMES, DARK_SURFACES, type DarkSurface } from './theme/themes'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CommandCategory =
  | 'General'
  | 'Spaces'
  | 'Layout'
  | 'Panels'
  | 'Context'
  | 'Browser'
  | 'Editor'
  | 'Terminal'
  | 'Git'
  | 'Agent'
  | 'Chat'
  | 'Kanban'
  | 'Wiki'
  | 'Prose'
  | 'Artifacts'

/** Display order for command palette category groups. */
export const CATEGORY_ORDER: CommandCategory[] = [
  'General',
  'Spaces',
  'Layout',
  'Panels',
  'Context',
  'Browser',
  'Editor',
  'Terminal',
  'Git',
  'Agent',
  'Chat',
  'Kanban',
  'Wiki',
  'Prose',
  'Artifacts'
]

export interface Command {
  id: string
  label: string
  category: CommandCategory
  /** Resolved key string in Nuxt UI format (e.g. `ctrl_shift_p`). Populated by useCommandRegistry. */
  shortcut?: string
  /** Callable handler. Populated by useCommandRegistry; no-op until registered. */
  action: () => void
  icon?: string
  /** Legacy or alternate searchable labels (matched in palette search, never displayed). */
  aliases?: string[]
  /**
   * The action puts focus somewhere itself (an inline edit, a moved card), so the
   * palette must not hand focus back to where it was opened on close.
   */
  handsOffFocus?: boolean
}

/** Static command shape before actions are wired in by the renderer. */
export type CommandSeed = Omit<Command, 'action' | 'shortcut'>

// ---------------------------------------------------------------------------
// Menu action → category mapping
// ---------------------------------------------------------------------------

const MENU_ACTION_CATEGORY: Record<MenuOwnedActionId, CommandCategory> = {
  'file:open': 'General',
  'file:openRecent': 'General',
  'file:save': 'General',
  'file:saveAll': 'General',
  'file:saveWorkspaceAs': 'General',
  'file:openWorkspace': 'General',
  'file:close': 'General',
  'edit:undo': 'Editor',
  'edit:redo': 'Editor',
  'edit:cut': 'Editor',
  'edit:copy': 'Editor',
  'edit:paste': 'Editor',
  'edit:selectAll': 'Editor',
  'edit:find': 'Editor',
  'edit:replace': 'Editor',
  'view:commandPalette': 'General',
  'view:explorer': 'Panels',
  'view:agents': 'Panels',
  'view:terminal': 'Panels',
  'view:checks': 'Panels',
  'view:chat': 'Panels',
  'view:prose': 'Panels',
  'view:git': 'Panels',
  'view:history': 'Panels',
  'view:editor': 'Panels',
  'view:preview': 'Panels',
  'view:insights': 'Panels',
  'view:wellbeing': 'Panels',
  'view:settings': 'Panels',
  'view:zoomIn': 'Layout',
  'view:zoomOut': 'Layout',
  'view:zoomReset': 'Layout',
  'go:file': 'General',
  'go:definition': 'Editor',
  'go:references': 'Editor',
  'go:symbol': 'Editor',
  'go:line': 'Editor',
  'panel:nextTab': 'Panels',
  'panel:previousTab': 'Panels',
  'panel:nextGroup': 'Panels',
  'panel:previousGroup': 'Panels',
  'agent:newChat': 'Chat',
  'help:about': 'General',
  'help:openSource': 'General'
}

const MENU_ACTION_ICON: Partial<Record<MenuOwnedActionId, string>> = {
  'file:open': 'i-tabler-folder-open',
  'file:save': 'i-tabler-download',
  'file:close': 'i-tabler-circle-x',
  'edit:undo': 'i-tabler-arrow-back-up',
  'edit:redo': 'i-tabler-arrow-forward-up',
  'edit:cut': 'i-tabler-scissors',
  'edit:copy': 'i-tabler-copy',
  'edit:paste': 'i-tabler-clipboard-text',
  'edit:find': 'i-tabler-search',
  'edit:replace': 'i-tabler-replace',
  'view:explorer': 'i-tabler-binary-tree',
  'view:agents': 'i-tabler-robot',
  'view:terminal': 'i-tabler-terminal-2',
  'view:checks': 'i-tabler-shield-check',
  'view:prose': 'i-tabler-feather',
  'view:git': 'i-tabler-git-branch',
  'view:history': 'i-tabler-git-fork',
  'view:editor': 'i-tabler-code',
  'view:preview': 'i-tabler-device-desktop',
  'view:insights': 'i-tabler-bolt',
  'view:wellbeing': 'i-tabler-heartbeat',
  'view:settings': 'i-tabler-settings',
  'view:zoomIn': 'i-tabler-zoom-in',
  'view:zoomOut': 'i-tabler-zoom-out',
  'view:zoomReset': 'i-tabler-zoom-scan',
  'go:file': 'i-tabler-search',
  'go:definition': 'i-tabler-external-link',
  'go:references': 'i-tabler-list-tree',
  'go:symbol': 'i-tabler-braces',
  'go:line': 'i-tabler-corner-down-right',
  'agent:newChat': 'i-tabler-message-2-plus',
  'help:about': 'i-tabler-info-circle',
  'file:saveWorkspaceAs': 'i-tabler-device-floppy',
  'file:openWorkspace': 'i-tabler-columns-2'
}

// ---------------------------------------------------------------------------
// Static seed registry — one entry per menu leaf
// ---------------------------------------------------------------------------

const MENU_ACTION_ALIASES: Partial<Record<MenuOwnedActionId, string[]>> = {
  'view:preview': ['Preview Panel', 'Toggle Preview']
}

function buildCommandSeed(): CommandSeed[] {
  const seeds: CommandSeed[] = []

  for (const group of menuSchema) {
    for (const section of group.sections) {
      for (const leaf of section) {
        // Palette commands are seeded by their own group below; hidden leaves
        // act on focus the palette itself holds while open.
        if (leaf.paletteHidden || isPaletteCommandAction(leaf.action)) continue
        const aliases = MENU_ACTION_ALIASES[leaf.action]
        seeds.push({
          id: leaf.action,
          label: leaf.label,
          category: MENU_ACTION_CATEGORY[leaf.action],
          icon: MENU_ACTION_ICON[leaf.action],
          ...(aliases ? { aliases } : {})
        })
      }
    }
  }

  return seeds
}

// ---------------------------------------------------------------------------
// Focus-panel command seeds — palette-only, not in the menu schema
// ---------------------------------------------------------------------------

const FOCUS_PANEL_SEEDS: CommandSeed[] = Object.values(PANEL_METADATA)
  .filter((meta) => !meta.internal)
  .map((meta) => ({
    id: `panel:focus-${meta.id}`,
    label: `Focus ${meta.title} Panel`,
    category: 'Panels' as CommandCategory,
    icon: meta.icon,
    ...(meta.id === 'preview' ? { aliases: ['Focus Preview Panel', 'Preview: Focus'] } : {})
  }))

/** Id prefix of the per-widget "Open … Widget" commands (useWidgetCommands). */
export const WIDGET_PANEL_COMMAND_PREFIX = 'panel:open-widget-'

/** Id prefix of manifest-declared v3 widget palette commands (WS55-2). */
export const WIDGET_COMMAND_PREFIX = 'widget:cmd:'

/**
 * The panel a view/focus command opens (`view:git`, `panel:focus-git` → `git`,
 * `panel:open-widget-<id>` / `widget:cmd:<id>:<cmd>` → `widget`), or null for
 * any other command. Lets the palette and menus hide commands for panels that
 * are turned off (WS24-2).
 */
export function commandPanelId(commandId: string): string | null {
  if (
    commandId.startsWith(WIDGET_PANEL_COMMAND_PREFIX) ||
    commandId.startsWith(WIDGET_COMMAND_PREFIX) ||
    commandId === 'widgets:install' ||
    commandId === 'widgets:link-dev' ||
    commandId === 'widgets:unlink-dev' ||
    commandId === 'widgets:restart-backend'
  ) {
    return 'widget'
  }
  if (
    commandId === 'browser:open' ||
    commandId === 'browser:new-tab' ||
    commandId === 'browser:close-tab' ||
    commandId === 'browser:toggle-annotate-mode' ||
    commandId === 'browser:toggle-review-tray' ||
    commandId === 'browser:start-micro-recording-viewport' ||
    commandId === 'browser:start-micro-recording-region' ||
    commandId.startsWith('preview:')
  ) {
    return 'preview'
  }
  if (
    commandId === 'browser:toggle-docked-insights' ||
    commandId === 'browser:undock-insights' ||
    commandId === 'browser:run-a11y-audit' ||
    commandId.startsWith('insights:')
  ) {
    return 'insights'
  }
  const match = /^(?:view:|panel:focus-)(.+)$/.exec(commandId)
  return match && PANEL_METADATA[match[1]] ? match[1] : null
}

/**
 * Commands offered only while a boolean setting is on (WS24-9 chat bounds,
 * WS24-10 workspaces). The palette and menus hide them; their handlers refuse
 * when the setting is off.
 */
export const COMMAND_SETTING_GATES: Readonly<
  Record<
    string,
    | 'chat.allowFafo'
    | 'chat.showEffortPicker'
    | 'chat.showSpinOffActions'
    | 'chat.allowAutoPermission'
    | 'workspaces.enabled'
    | 'prose.ai.enabled'
  >
> = {
  'chat:toggle-fafo': 'chat.allowFafo',
  'chat:effort-increase': 'chat.showEffortPicker',
  'chat:effort-decrease': 'chat.showEffortPicker',
  'chat:spin-off': 'chat.showSpinOffActions',
  'chat:permission-allow-always': 'chat.allowAutoPermission',
  'workspace:add-folder': 'workspaces.enabled',
  'workspace:remove-folder': 'workspaces.enabled',
  'workspace:switch-active-repo': 'workspaces.enabled',
  'file:saveWorkspaceAs': 'workspaces.enabled',
  'file:openWorkspace': 'workspaces.enabled',
  'prose:ai-rewrite': 'prose.ai.enabled',
  'prose:ai-expand': 'prose.ai.enabled',
  'prose:ai-summarize': 'prose.ai.enabled',
  'prose:ai-continue': 'prose.ai.enabled'
}

const PANEL_PICKER_SEEDS: CommandSeed[] = [
  {
    id: 'panel:add-to-group',
    label: 'Panels: Add Panel to Group…',
    category: 'Panels',
    icon: 'i-tabler-square-plus'
  }
]

// ---------------------------------------------------------------------------
// Preset switching seeds — palette-only
// ---------------------------------------------------------------------------

const PRESET_ICONS: Record<string, string> = {
  Orchestration: 'i-tabler-network',
  Minimal: 'i-tabler-arrows-minimize',
  Writing: 'i-tabler-pencil',
  Designer: 'i-tabler-palette',
  Agentic: 'i-tabler-robot'
}

const PRESET_SEEDS: CommandSeed[] = [
  ...['Orchestration', 'Minimal', 'Writing', 'Designer', 'Agentic'].map((name) => ({
    id: `layout:preset-${name.toLowerCase()}`,
    label: `Switch to ${name} Layout`,
    category: 'Layout' as CommandCategory,
    icon: PRESET_ICONS[name]
  })),
  {
    id: 'layout:reset-preset',
    label: 'Reset Current Layout Preset',
    category: 'Layout',
    icon: 'i-tabler-restore'
  }
]

const MODE_SEEDS: CommandSeed[] = [
  {
    id: 'layout:toggle-mode',
    label: 'Toggle Editor Mode',
    category: 'Layout',
    icon: 'i-tabler-layout-sidebar'
  }
]

// ---------------------------------------------------------------------------
// Context card command seeds — palette-only
// ---------------------------------------------------------------------------

const CONTEXT_SEEDS: CommandSeed[] = [
  {
    id: 'context:clear-all',
    label: 'Clear All Context Cards',
    category: 'Context',
    icon: 'i-tabler-trash'
  },
  {
    id: 'context:pin-selection',
    label: 'Pin Current Selection',
    category: 'Context',
    icon: 'i-tabler-pin'
  },
  {
    id: 'context:toggle-preview',
    label: 'Toggle Context Card Preview',
    category: 'Context',
    icon: 'i-tabler-eye'
  }
]

// ---------------------------------------------------------------------------
// Browser command seeds — palette-only (legacy `preview:*` ids preserved)
// ---------------------------------------------------------------------------

const BROWSER_SEEDS: CommandSeed[] = [
  {
    id: 'browser:open',
    label: 'Browser: Open / Focus',
    aliases: ['Preview: Open', 'Open Preview', 'Open Browser'],
    category: 'Browser',
    icon: 'i-tabler-device-desktop'
  },
  {
    id: 'browser:new-tab',
    label: 'Browser: New Tab',
    aliases: ['Preview: New Tab', 'New Browser Tab'],
    category: 'Browser',
    icon: 'i-tabler-plus'
  },
  {
    id: 'browser:close-tab',
    label: 'Browser: Close Tab',
    aliases: ['Preview: Close Tab', 'Close Browser Tab'],
    category: 'Browser',
    icon: 'i-tabler-x'
  },
  {
    id: 'browser:toggle-docked-insights',
    label: 'Browser: Toggle Docked Insights',
    aliases: [
      'Preview: Toggle Docked Insights',
      'Toggle Insights Drawer',
      'Insights: Toggle Docked'
    ],
    category: 'Browser',
    icon: 'i-tabler-bolt'
  },
  {
    id: 'browser:undock-insights',
    label: 'Browser: Undock Insights',
    aliases: ['Preview: Undock Insights', 'Insights: Undock to Panel'],
    category: 'Browser',
    icon: 'i-tabler-external-link'
  },
  {
    id: 'browser:run-a11y-audit',
    label: 'Browser: Run Accessibility Audit',
    aliases: [
      'Run Accessibility Audit',
      'Accessibility Audit',
      'Preview: Run Accessibility Audit',
      'A11y Audit'
    ],
    category: 'Browser',
    icon: 'i-tabler-accessible'
  },
  {
    id: 'browser:toggle-annotate-mode',
    label: 'Browser: Toggle Annotate Mode (DOM / Text)',
    aliases: [
      'Toggle Annotate Mode',
      'Annotate Mode',
      'Browser: Annotate',
      'Preview: Toggle Annotate Mode',
      'DOM / Text Annotate'
    ],
    category: 'Browser',
    icon: 'i-tabler-highlight'
  },
  {
    id: 'browser:toggle-review-tray',
    label: 'Browser: Toggle Review Tray',
    aliases: ['Review Tray', 'Toggle Review Tray', 'Preview: Review Tray'],
    category: 'Browser',
    icon: 'i-tabler-clipboard-list'
  },
  {
    id: 'browser:start-micro-recording-viewport',
    label: 'Browser: Start Micro-Recording (Viewport)',
    aliases: ['Record Viewport', 'Start Browser Recording'],
    category: 'Browser',
    icon: 'i-tabler-video'
  },
  {
    id: 'browser:start-micro-recording-region',
    label: 'Browser: Start Micro-Recording (Region)',
    aliases: ['Record Region', 'Record Marquee', 'Start Region Recording'],
    category: 'Browser',
    icon: 'i-tabler-crop'
  },
  {
    id: 'preview:start',
    label: 'Browser: Start',
    aliases: ['Start Preview', 'Preview: Start'],
    category: 'Browser',
    icon: 'i-tabler-player-play'
  },
  {
    id: 'preview:stop',
    label: 'Browser: Stop',
    aliases: ['Stop Preview', 'Preview: Stop'],
    category: 'Browser',
    icon: 'i-tabler-square'
  },
  {
    id: 'preview:reload',
    label: 'Browser: Reload',
    aliases: ['Reload Preview', 'Preview: Reload'],
    category: 'Browser',
    icon: 'i-tabler-refresh'
  },
  {
    id: 'preview:switch-config',
    label: 'Browser: Switch Build Config',
    aliases: ['Switch Build Config', 'Preview: Switch Build Config'],
    category: 'Browser',
    icon: 'i-tabler-settings-2'
  },
  {
    id: 'preview:toggle-picker',
    label: 'Browser: Toggle Picker Mode',
    aliases: ['Toggle Picker Mode', 'Preview: Toggle Picker Mode'],
    category: 'Browser',
    icon: 'i-tabler-crosshair'
  },
  {
    id: 'preview:focus-url-bar',
    label: 'Browser: Focus URL Bar',
    aliases: ['Focus Preview URL Bar', 'Preview: Focus URL Bar'],
    category: 'Browser',
    icon: 'i-tabler-link'
  },
  {
    id: 'preview:toggle-screenshot-capture',
    label: 'Browser: Toggle Screenshot Capture',
    aliases: ['Toggle Screenshot Capture', 'Preview: Toggle Screenshot Capture'],
    category: 'Browser',
    icon: 'i-tabler-camera'
  },
  {
    id: 'preview:capture-screenshot',
    label: 'Browser: Capture Element Screenshot',
    aliases: ['Capture Element Screenshot', 'Preview: Capture Element Screenshot'],
    category: 'Browser',
    icon: 'i-tabler-camera'
  },
  {
    id: 'preview:zoom-in',
    label: 'Browser: Zoom In',
    aliases: ['Zoom In Preview', 'Preview: Zoom In'],
    category: 'Browser',
    icon: 'i-tabler-zoom-in'
  },
  {
    id: 'preview:zoom-out',
    label: 'Browser: Zoom Out',
    aliases: ['Zoom Out Preview', 'Preview: Zoom Out'],
    category: 'Browser',
    icon: 'i-tabler-zoom-out'
  },
  {
    id: 'preview:zoom-reset',
    label: 'Browser: Reset Zoom',
    aliases: ['Reset Preview Zoom', 'Preview: Reset Zoom'],
    category: 'Browser',
    icon: 'i-tabler-zoom-scan'
  }
]

// ---------------------------------------------------------------------------
// Explorer command seeds — palette-only
// ---------------------------------------------------------------------------

const EXPLORER_SEEDS: CommandSeed[] = [
  {
    id: 'explorer:toggle-ignored-files',
    label: 'Toggle Ignored Files',
    category: 'Panels',
    icon: 'i-tabler-eye-off'
  },
  {
    id: 'explorer:new-file',
    label: 'Explorer: New File',
    category: 'Panels',
    icon: 'i-tabler-file-plus'
  },
  {
    id: 'explorer:new-folder',
    label: 'Explorer: New Folder',
    category: 'Panels',
    icon: 'i-tabler-folder-plus'
  },
  {
    id: 'explorer:collapse-all',
    label: 'Explorer: Collapse All',
    category: 'Panels',
    icon: 'i-tabler-caret-up-down'
  },
  {
    id: 'explorer:refresh',
    label: 'Explorer: Refresh',
    category: 'Panels',
    icon: 'i-tabler-refresh'
  },
  {
    id: 'explorer:find-in-files',
    label: 'Explorer: Find in Files',
    category: 'Panels',
    icon: 'i-tabler-file-text-search'
  },
  {
    id: 'explorer:replace-in-files',
    label: 'Explorer: Replace in Files',
    category: 'Panels',
    icon: 'i-tabler-replace'
  },
  {
    id: 'explorer:reveal-active',
    label: 'Explorer: Reveal Active File',
    category: 'Panels',
    icon: 'i-tabler-current-location'
  },
  {
    id: 'explorer:rename',
    label: 'Explorer: Rename Selected',
    category: 'Panels',
    icon: 'i-tabler-pencil'
  },
  {
    id: 'explorer:delete',
    label: 'Explorer: Delete Selected',
    category: 'Panels',
    icon: 'i-tabler-trash'
  },
  {
    id: 'picker:open',
    label: 'Open Project Picker',
    category: 'Panels',
    icon: 'i-tabler-columns-2'
  }
]

// ---------------------------------------------------------------------------
// Workspace command seeds — palette-only (WS19-16). Save/Open Workspace come
// from the File-menu schema; these three have no menu home.
// ---------------------------------------------------------------------------

const WORKSPACE_SEEDS: CommandSeed[] = [
  {
    id: 'workspace:add-folder',
    label: 'Add Folder to Workspace…',
    category: 'General',
    icon: 'i-tabler-folder-plus'
  },
  {
    id: 'workspace:remove-folder',
    label: 'Remove Folder from Workspace…',
    category: 'General',
    icon: 'i-tabler-folder-minus'
  },
  {
    id: 'workspace:switch-active-repo',
    label: 'Switch Active Repo…',
    category: 'General',
    icon: 'i-tabler-git-branch'
  }
]

// ---------------------------------------------------------------------------
// Agent command seeds — palette-only
// ---------------------------------------------------------------------------

const AGENT_SEEDS: CommandSeed[] = [
  {
    id: 'agents:bridge-status',
    label: 'Show Kleron Bridge Status',
    category: 'Agent',
    icon: 'i-tabler-plug-connected'
  },
  {
    id: 'agents:bridge-restart',
    label: 'Restart Kleron Bridge',
    category: 'Agent',
    icon: 'i-tabler-rotate'
  },
  {
    id: 'agents:toggle-codex-multiturn',
    label: 'Toggle Codex Multi-Turn Chat',
    category: 'Agent',
    icon: 'i-tabler-messages'
  },
  {
    id: 'agents:toggle-delegator-routing',
    label: 'Delegator: Toggle Smart Routing',
    category: 'Agent',
    icon: 'i-tabler-route'
  },
  {
    id: 'agents:next-routing-profile',
    label: 'Delegator: Switch Default Routing Profile',
    category: 'Agent',
    icon: 'i-tabler-route'
  },
  {
    id: 'agents:clear-always-allowed',
    label: 'Clear Always-Allowed Agent Tools',
    category: 'Agent',
    icon: 'i-tabler-shield-x'
  },
  {
    id: 'agents:refresh-kiro-models',
    label: 'Refresh Kiro Models',
    category: 'Agent',
    icon: 'i-tabler-refresh'
  },
  {
    id: 'agents:clear-run-history',
    label: 'Agents: Clear Run History',
    category: 'Agent',
    icon: 'i-tabler-history'
  }
]

// ---------------------------------------------------------------------------
// Chat permission command seeds — palette-only
// ---------------------------------------------------------------------------

const CHAT_SEEDS: CommandSeed[] = [
  {
    id: 'chat:permission-allow',
    label: 'Chat: Allow Pending Tool',
    category: 'Chat',
    icon: 'i-tabler-check'
  },
  {
    id: 'chat:permission-allow-always',
    label: 'Chat: Always Allow (Auto Mode)',
    category: 'Chat',
    icon: 'i-tabler-checks'
  },
  {
    id: 'chat:permission-deny',
    label: 'Chat: Deny Pending Tool',
    category: 'Chat',
    icon: 'i-tabler-x'
  },
  {
    id: 'chat:permission-cycle-mode',
    label: 'Chat: Cycle Permission Mode',
    category: 'Chat',
    icon: 'i-tabler-shield-check'
  },
  {
    id: 'chat:select-agent',
    label: 'Chat: Select Agent',
    category: 'Chat',
    icon: 'i-tabler-robot'
  },
  {
    id: 'chat:attach',
    label: 'Chat: Attach File, Doc, Artifact or Card…',
    category: 'Chat',
    icon: 'i-tabler-plus'
  },
  {
    id: 'chat:spin-off',
    label: 'Chat: Spin Off Side Chat from Selection or Latest Reply',
    category: 'Chat',
    icon: 'i-tabler-layout-board-split'
  },
  {
    id: 'chat:effort-increase',
    label: 'Chat: Increase Effort',
    category: 'Chat',
    icon: 'i-tabler-chevron-up'
  },
  {
    id: 'chat:effort-decrease',
    label: 'Chat: Decrease Effort',
    category: 'Chat',
    icon: 'i-tabler-chevron-down'
  },
  {
    id: 'chat:toggle-fafo',
    label: 'Chat: Toggle FAFO Mode',
    category: 'Chat',
    icon: 'i-tabler-bomb'
  },
  {
    id: 'chat:refresh-usage',
    label: 'Chat: Refresh Provider Usage',
    category: 'Chat',
    icon: 'i-tabler-gauge'
  },
  {
    id: 'chat:speak-last',
    label: 'Chat: Speak Last Assistant Message',
    category: 'Chat',
    icon: 'i-tabler-volume'
  },
  {
    id: 'chat:stop-speech',
    label: 'Chat: Stop Speech',
    category: 'Chat',
    icon: 'i-tabler-square'
  },
  {
    id: 'chat:toggle-dictation',
    label: 'Chat: Start/Stop Dictation',
    category: 'Chat',
    icon: 'i-tabler-microphone'
  },
  {
    id: 'chat:download-stt-model',
    label: 'Chat: Download Speech-to-Text Model',
    category: 'Chat',
    icon: 'i-tabler-download'
  },
  {
    id: 'chat:cycle-density',
    label: 'Chat: Cycle Density',
    category: 'Chat',
    icon: 'i-tabler-layout-rows'
  },
  {
    id: 'chat:cycle-verbosity',
    label: 'Chat: Cycle Verbosity',
    category: 'Chat',
    icon: 'i-tabler-adjustments-horizontal'
  },
  {
    id: 'chat:show-earlier',
    label: 'Chat: Show Earlier Messages',
    category: 'Chat',
    icon: 'i-tabler-chevron-up'
  },
  {
    id: 'chat:rolodex-toggle',
    label: 'Chat: Toggle Rolodex',
    category: 'Chat',
    icon: 'i-tabler-versions'
  },
  {
    id: 'chat:rolodex-next',
    label: 'Chat: Jump to Next Rolodex Mark',
    category: 'Chat',
    icon: 'i-tabler-chevron-down'
  },
  {
    id: 'chat:rolodex-previous',
    label: 'Chat: Jump to Previous Rolodex Mark',
    category: 'Chat',
    icon: 'i-tabler-chevron-up'
  },
  {
    id: 'chat:stop-turn',
    label: 'Chat: Stop Current Turn',
    category: 'Chat',
    icon: 'i-tabler-square'
  },
  {
    id: 'chat:stop-delegates',
    label: 'Chat: Stop Delegates',
    category: 'Chat',
    icon: 'i-tabler-square'
  },
  {
    id: 'chat:run-delegates-again',
    label: 'Chat: Run Interrupted Delegates Again',
    category: 'Chat',
    icon: 'i-tabler-refresh'
  },
  {
    id: 'chat:continue-turn',
    label: 'Chat: Continue Cut-Off Turn',
    category: 'Chat',
    icon: 'i-tabler-player-play'
  },
  {
    id: 'chat:push-queued',
    label: 'Chat: Push Next Queued Message',
    category: 'Chat',
    icon: 'i-tabler-corner-right-up'
  },
  {
    id: 'chat:clear-queue',
    label: 'Chat: Clear Message Queue',
    category: 'Chat',
    icon: 'i-tabler-playlist-x'
  },
  {
    id: 'chat:compact-context',
    label: 'Chat: Compact Context',
    category: 'Chat',
    icon: 'i-tabler-fold'
  },
  {
    id: 'chat:distill-to-wiki',
    label: 'Chat: Distill Chat to Wiki',
    category: 'Chat',
    icon: 'i-tabler-book-upload'
  },
  {
    id: 'chat:preview-handoff',
    label: 'Chat: Preview Next Handoff Context',
    category: 'Chat',
    icon: 'i-tabler-arrows-exchange'
  },
  {
    id: 'chat:expand-all-subagents',
    label: 'Chat: Expand All Subagents',
    category: 'Chat',
    icon: 'i-tabler-arrows-vertical'
  },
  {
    id: 'chat:collapse-all-subagents',
    label: 'Chat: Collapse All Subagents',
    category: 'Chat',
    icon: 'i-tabler-fold'
  },
  {
    id: 'chat:toggle-subagent-drawer',
    label: 'Chat: Toggle Subagent Drawer',
    category: 'Chat',
    icon: 'i-tabler-layout-bottombar'
  },
  {
    id: 'chat:new-group',
    label: 'Chat: New Group',
    category: 'Chat',
    icon: 'i-tabler-folder-plus'
  },
  {
    id: 'chat:open-group',
    label: 'Chat: Open Group…',
    category: 'Chat',
    icon: 'i-tabler-folder-open'
  },
  {
    id: 'chat:toggle-sidebar',
    label: 'Chat: Toggle Chat Sidebar',
    category: 'Chat',
    icon: 'i-tabler-layout-sidebar'
  }
]

// ---------------------------------------------------------------------------
// Git command seeds — palette-only
//
// Zero-arg ops (pull/push/fetch/stash/stash-pop) run through the normal
// registerAction path. The input/confirm ops (checkout/merge/rebase/
// create-branch/commit/discard-all) are intercepted by id inside
// CommandPalette.vue, which collects input via an in-palette sub-phase and
// calls the run* helpers from useGitCommands.ts — they never call cmd.action().
// ---------------------------------------------------------------------------

const GIT_SEEDS: CommandSeed[] = [
  { id: 'git:pull', label: 'Git: Pull', category: 'Git', icon: 'i-tabler-arrow-down' },
  { id: 'git:push', label: 'Git: Push', category: 'Git', icon: 'i-tabler-arrow-up' },
  { id: 'git:fetch', label: 'Git: Fetch', category: 'Git', icon: 'i-tabler-refresh' },
  {
    id: 'git:commit',
    label: 'Git: Commit',
    category: 'Git',
    icon: 'i-tabler-git-commit'
  },
  {
    id: 'git:create-branch',
    label: 'Git: Create Branch',
    category: 'Git',
    icon: 'i-tabler-git-branch'
  },
  {
    id: 'git:checkout-branch',
    label: 'Git: Checkout Branch',
    category: 'Git',
    icon: 'i-tabler-git-branch'
  },
  { id: 'git:merge', label: 'Git: Merge Branch', category: 'Git', icon: 'i-tabler-git-merge' },
  {
    id: 'git:rebase',
    label: 'Git: Rebase onto Branch',
    category: 'Git',
    icon: 'i-tabler-git-pull-request'
  },
  {
    id: 'git:stash',
    label: 'Git: Stash Changes',
    category: 'Git',
    icon: 'i-tabler-archive'
  },
  {
    id: 'git:stash-pop',
    label: 'Git: Stash Pop',
    category: 'Git',
    icon: 'i-tabler-archive-restore'
  },
  {
    id: 'git:discard-all',
    label: 'Git: Discard All Changes',
    category: 'Git',
    icon: 'i-tabler-trash'
  }
]

// ---------------------------------------------------------------------------
// Insights command seeds — palette-only
// ---------------------------------------------------------------------------

const INSIGHTS_SEEDS: CommandSeed[] = [
  {
    id: 'insights:show-console',
    label: 'Insights: Show Console',
    category: 'Panels',
    icon: 'i-tabler-terminal-2'
  },
  {
    id: 'insights:show-network',
    label: 'Insights: Show Network',
    category: 'Panels',
    icon: 'i-tabler-world'
  },
  {
    id: 'insights:show-storage',
    label: 'Insights: Show Storage',
    category: 'Panels',
    icon: 'i-tabler-database'
  },
  {
    id: 'insights:show-a11y',
    label: 'Insights: Show Accessibility',
    aliases: ['Insights: Accessibility', 'Show Accessibility Audit'],
    category: 'Panels',
    icon: 'i-tabler-accessible'
  },
  {
    id: 'insights:clear-tab',
    label: 'Insights: Clear Current Tab',
    category: 'Panels',
    icon: 'i-tabler-trash'
  },
  {
    id: 'insights:refresh-storage',
    label: 'Insights: Refresh Storage',
    category: 'Panels',
    icon: 'i-tabler-refresh'
  }
]

// ---------------------------------------------------------------------------
// Terminal command seeds — palette-only
// ---------------------------------------------------------------------------

const TERMINAL_SEEDS: CommandSeed[] = [
  {
    id: 'terminal:new-panel',
    label: 'New Terminal Panel',
    category: 'Terminal',
    icon: 'i-tabler-terminal-2'
  }
]

// ---------------------------------------------------------------------------
// Kanban command seeds — palette-only
// ---------------------------------------------------------------------------

const KANBAN_SEEDS: CommandSeed[] = [
  {
    id: 'checks:run',
    label: 'Run Checks',
    category: 'Kanban',
    icon: 'i-tabler-shield-check'
  },
  {
    id: 'checks:generate',
    label: 'Generate Checks with Agent',
    category: 'Kanban',
    icon: 'i-tabler-sparkles'
  },
  {
    id: 'kanban:open-board',
    label: 'Open Kanban Board',
    category: 'Kanban',
    icon: 'i-tabler-layout-kanban'
  },
  {
    id: 'kanban:init-board',
    label: 'Initialize Kanban Board',
    category: 'Kanban',
    icon: 'i-tabler-layout-kanban'
  },
  {
    id: 'kanban:keep-board-local',
    label: 'Keep board local (git-exclude)',
    category: 'Kanban',
    icon: 'i-tabler-eye-off'
  },
  {
    id: 'kanban:new-card',
    label: 'New Kanban Card',
    category: 'Kanban',
    icon: 'i-tabler-plus'
  },
  {
    id: 'kanban:open-scope-deck',
    label: 'Open Kanban Scope Deck',
    category: 'Kanban',
    icon: 'i-tabler-compass'
  },
  {
    id: 'kanban:filter',
    label: 'Filter Kanban Cards',
    category: 'Kanban',
    icon: 'i-tabler-filter'
  },
  {
    id: 'kanban:toggle-view-mode',
    label: 'Toggle Kanban Board / List View',
    category: 'Kanban',
    icon: 'i-tabler-table'
  },
  {
    id: 'kanban:toggle-group-by-workstream',
    label: 'Toggle Kanban Group by Workstream',
    category: 'Kanban',
    icon: 'i-tabler-stack-2'
  },
  {
    id: 'kanban:toggle-inspector-mode',
    label: 'Toggle Kanban Inspector Layout (Bottom Split / Canvas Push)',
    category: 'Kanban',
    icon: 'i-tabler-layout-bottombar'
  },
  {
    id: 'kanban:prev-card',
    label: 'Previous Kanban Card',
    category: 'Kanban',
    icon: 'i-tabler-chevron-left'
  },
  {
    id: 'kanban:next-card',
    label: 'Next Kanban Card',
    category: 'Kanban',
    icon: 'i-tabler-chevron-right'
  },
  {
    id: 'kanban:kickoff-card',
    label: 'Kick Off Pinned Kanban Card',
    category: 'Kanban',
    icon: 'i-tabler-rocket'
  },
  {
    id: 'kanban:create-branch',
    label: 'Create Branch for Card',
    category: 'Kanban',
    icon: 'i-tabler-git-branch'
  },
  {
    id: 'kanban:copy-branch-name',
    label: 'Copy Card Branch Name',
    category: 'Kanban',
    icon: 'i-tabler-git-branch'
  },
  {
    id: 'kanban:copy-pr-meta',
    label: 'Copy Card PR Title & Footer',
    category: 'Kanban',
    icon: 'i-tabler-git-pull-request'
  },
  {
    id: 'kanban:manage-workstreams',
    label: 'Manage Workstreams',
    category: 'Kanban',
    icon: 'i-tabler-stack-2'
  },
  {
    id: 'kanban:new-workstream',
    label: 'New Workstream',
    category: 'Kanban',
    icon: 'i-tabler-plus'
  },
  {
    id: 'kanban:import-ticket',
    label: 'Import external ticket',
    category: 'Kanban',
    icon: 'i-tabler-ticket'
  },
  {
    id: 'kanban:refresh-tickets',
    label: 'Refresh linked tickets',
    category: 'Kanban',
    icon: 'i-tabler-refresh'
  },
  {
    id: 'kanban:copy-workstream-summary',
    label: 'Kanban: Copy workstream status summary',
    category: 'Kanban',
    icon: 'i-tabler-clipboard-list'
  },
  {
    id: 'kanban:move-card-up',
    label: 'Move Selected Card Up',
    category: 'Kanban',
    icon: 'i-tabler-arrow-up',
    handsOffFocus: true
  },
  {
    id: 'kanban:move-card-down',
    label: 'Move Selected Card Down',
    category: 'Kanban',
    icon: 'i-tabler-arrow-down',
    handsOffFocus: true
  },
  {
    id: 'kanban:move-card-left',
    label: 'Move Selected Card to Previous Column',
    category: 'Kanban',
    icon: 'i-tabler-arrow-left',
    handsOffFocus: true
  },
  {
    id: 'kanban:move-card-right',
    label: 'Move Selected Card to Next Column',
    category: 'Kanban',
    icon: 'i-tabler-arrow-right',
    handsOffFocus: true
  },
  {
    id: 'kanban:rename-card',
    label: 'Rename Selected Card',
    category: 'Kanban',
    icon: 'i-tabler-pencil',
    handsOffFocus: true
  },
  {
    id: 'palette:kanban',
    label: 'Go to Kanban Card…',
    category: 'Kanban',
    icon: 'i-tabler-layout-kanban'
  }
]

// ---------------------------------------------------------------------------
// Wiki command seeds — palette-only
// ---------------------------------------------------------------------------

const WIKI_SEEDS: CommandSeed[] = [
  {
    id: 'wiki:open-panel',
    label: 'Open Wiki Panel',
    category: 'Wiki',
    icon: 'i-tabler-book-2'
  },
  {
    id: 'wiki:new-doc',
    label: 'New Wiki Doc',
    category: 'Wiki',
    icon: 'i-tabler-file-plus'
  },
  {
    id: 'wiki:toggle-edit',
    label: 'Toggle Wiki Read/Edit Mode',
    category: 'Wiki',
    icon: 'i-tabler-pencil'
  },
  {
    id: 'wiki:search',
    label: 'Search Wiki',
    category: 'Wiki',
    icon: 'i-tabler-search'
  },
  {
    id: 'wiki:open-scope-deck',
    label: 'Open Wiki Scope Deck',
    category: 'Wiki',
    icon: 'i-tabler-compass'
  },
  {
    id: 'palette:wiki',
    label: 'Go to Wiki Doc…',
    category: 'Wiki',
    icon: 'i-tabler-book-2'
  },
  {
    id: 'wiki:back',
    label: 'Wiki: Back',
    category: 'Wiki',
    icon: 'i-tabler-arrow-left'
  },
  {
    id: 'wiki:forward',
    label: 'Wiki: Forward',
    category: 'Wiki',
    icon: 'i-tabler-arrow-right'
  }
]

// ---------------------------------------------------------------------------
// Prose command seeds — palette-only (WS27)
// ---------------------------------------------------------------------------

const PROSE_SEEDS: CommandSeed[] = [
  {
    id: 'prose:toggle-source',
    label: 'Prose: Toggle Source Mode',
    category: 'Prose',
    icon: 'i-tabler-code'
  },
  {
    id: 'prose:toggle-navigator',
    label: 'Prose: Toggle Navigator',
    category: 'Prose',
    icon: 'i-tabler-layout-sidebar'
  },
  {
    id: 'prose:search',
    label: 'Prose: Search Pinned Folders',
    category: 'Prose',
    icon: 'i-tabler-search'
  },
  {
    id: 'prose:pin-folder',
    label: 'Prose: Pin Folder…',
    category: 'Prose',
    icon: 'i-tabler-pin'
  },
  {
    id: 'prose:new-doc',
    label: 'Prose: New Doc',
    category: 'Prose',
    icon: 'i-tabler-file-plus'
  },
  {
    id: 'prose:new-folder',
    label: 'Prose: New Folder',
    category: 'Prose',
    icon: 'i-tabler-folder-plus'
  },
  {
    id: 'prose:promote-to-wiki',
    label: 'Prose: Promote to Wiki',
    category: 'Prose',
    icon: 'i-tabler-book-upload'
  },
  {
    id: 'prose:ai-rewrite',
    label: 'Prose: Rewrite Selection',
    category: 'Prose',
    icon: 'i-tabler-wand'
  },
  {
    id: 'prose:ai-expand',
    label: 'Prose: Expand Selection',
    category: 'Prose',
    icon: 'i-tabler-arrows-vertical'
  },
  {
    id: 'prose:ai-summarize',
    label: 'Prose: Summarize Selection',
    category: 'Prose',
    icon: 'i-tabler-list-details'
  },
  {
    id: 'prose:ai-continue',
    label: 'Prose: Continue Writing',
    category: 'Prose',
    icon: 'i-tabler-pencil'
  }
]

// ---------------------------------------------------------------------------
// Artifact command seeds — palette-only (WS14-3)
// ---------------------------------------------------------------------------

const ARTIFACT_SEEDS: CommandSeed[] = [
  {
    id: 'artifact:open-latest',
    label: 'Open Latest Artifact',
    category: 'Artifacts',
    icon: 'i-tabler-category'
  },
  {
    id: 'artifact:refine',
    label: 'Refine Artifact With…',
    category: 'Artifacts',
    icon: 'i-tabler-wand'
  },
  {
    id: 'artifact:close-all',
    label: 'Close All Artifact Panels',
    category: 'Artifacts',
    icon: 'i-tabler-x'
  },
  {
    id: 'artifact:open-scope-deck',
    label: 'Open Artifacts Scope Deck',
    category: 'Artifacts',
    icon: 'i-tabler-compass'
  },
  {
    id: 'editor:open-scope-deck',
    label: 'Open Editor Scope Deck',
    category: 'Editor',
    icon: 'i-tabler-compass'
  },
  {
    id: 'media:open-scope-deck',
    label: 'Open Media Scope Deck',
    category: 'Panels',
    icon: 'i-tabler-compass'
  },
  {
    id: 'palette:artifact',
    label: 'Go to Artifact…',
    category: 'Artifacts',
    icon: 'i-tabler-category'
  }
]

// ---------------------------------------------------------------------------
// Settings command seeds — palette-only
// ---------------------------------------------------------------------------

const SETTINGS_SEEDS: CommandSeed[] = [
  {
    id: 'settings:open-mcp',
    label: 'Settings: Open Agent Bridge (MCP)',
    category: 'Panels',
    icon: 'i-tabler-plug'
  },
  {
    id: 'settings:open-ollama',
    label: 'Settings: Open Local Models',
    category: 'Panels',
    icon: 'simple-icons:ollama'
  },
  {
    id: 'settings:open-runtime-adapter',
    label: 'Settings: Open Providers',
    category: 'Panels',
    icon: 'i-tabler-robot'
  },
  {
    id: 'settings:open-delegator-router',
    label: 'Settings: Open Smart Routing',
    category: 'Panels',
    icon: 'i-tabler-route'
  },
  {
    id: 'settings:open-familiar',
    label: 'Settings: Open Squad',
    category: 'Panels',
    icon: 'i-tabler-paw'
  },
  {
    id: 'settings:open-project-management',
    label: 'Settings: Open Kanban & Workstreams',
    category: 'Panels',
    icon: 'i-tabler-layout-kanban'
  },
  {
    id: 'settings:open-language-servers',
    label: 'Language Servers: Open Settings',
    category: 'Panels',
    icon: 'i-tabler-file-settings'
  },
  {
    id: 'settings:open-appearance',
    label: 'Settings: Open Appearance',
    category: 'Panels',
    icon: 'i-tabler-palette'
  },
  {
    id: 'settings:open-shortcuts',
    label: 'Settings: Open Keyboard Shortcuts',
    category: 'Panels',
    icon: 'i-tabler-keyboard'
  },
  {
    id: 'settings:open-storage',
    label: 'Settings: Open Storage',
    category: 'Panels',
    icon: 'i-tabler-disc'
  },
  {
    id: 'storage:clear-cache',
    label: 'Storage: Clear Caches',
    category: 'Panels',
    icon: 'i-tabler-eraser'
  },
  {
    id: 'settings:open-notifications',
    label: 'Settings: Open Notification Settings',
    category: 'Panels',
    icon: 'i-tabler-bell'
  },
  {
    id: 'notifications:test',
    label: 'Notifications: Send Test Notification',
    category: 'Panels',
    icon: 'i-tabler-bell-ringing'
  },
  {
    id: 'settings:open-provider-keys',
    label: 'Settings: Open Provider API Keys',
    category: 'Panels',
    icon: 'i-tabler-key'
  },
  {
    id: 'openrouter:refresh-models',
    label: 'OpenRouter: Refresh Models',
    category: 'Panels',
    icon: 'i-tabler-refresh'
  },
  {
    id: 'vercel-gateway:refresh-models',
    label: 'Vercel AI Gateway: Refresh Models',
    category: 'Panels',
    icon: 'i-tabler-refresh'
  },
  {
    id: 'ollama:pull-model',
    label: 'Ollama: Pull a Model…',
    category: 'Panels',
    icon: 'i-tabler-download'
  },
  {
    id: 'models:manage-visible-brands',
    label: 'Models: Manage Visible Brands',
    category: 'Agent',
    icon: 'i-tabler-adjustments-horizontal'
  },
  {
    id: 'models:clear-recent',
    label: 'Models: Clear Recent Models',
    category: 'Agent',
    icon: 'i-tabler-history'
  }
]

const DARK_SURFACE_LABELS: Record<DarkSurface, string> = {
  default: 'Default',
  dim: 'Dim',
  oled: 'OLED Black'
}

const HUB_BACKDROP_LABELS: Record<HubBackdropStyle, string> = {
  halftone: 'Hex Halftone',
  static: 'Static',
  off: 'Off'
}

const HUB_BACKDROP_ICONS: Record<HubBackdropStyle, string> = {
  halftone: 'i-tabler-hexagon',
  static: 'i-tabler-photo',
  off: 'i-tabler-eye-off'
}

const WIDGET_SEEDS: CommandSeed[] = [
  {
    id: 'widgets:install',
    label: 'Widgets: Install Widget…',
    category: 'General',
    icon: 'i-tabler-download'
  },
  {
    id: 'widgets:reload',
    label: 'Widgets: Reload Custom Widgets',
    category: 'General',
    icon: 'i-tabler-refresh'
  },
  {
    id: 'widgets:open-folder',
    label: 'Widgets: Open Widgets Folder',
    category: 'General',
    icon: 'i-tabler-folder-open'
  },
  {
    id: 'widgets:toggle-dev-mode',
    label: 'Widgets: Toggle Widget Dev Mode',
    category: 'General',
    icon: 'i-tabler-play-bug'
  },
  {
    id: 'widgets:restart-backend',
    label: 'Widgets: Restart Widget Backend',
    category: 'General',
    icon: 'i-tabler-rotate-clockwise'
  }
]

const APPEARANCE_SEEDS: CommandSeed[] = [
  {
    id: 'settings:open-noctalia',
    label: 'Settings: Desktop Color Sync (Noctalia, matugen, KDE, Omarchy)',
    category: 'General',
    icon: 'i-tabler-palette'
  },
  {
    id: 'appearance:light',
    label: 'Appearance: Light Mode',
    category: 'General',
    icon: 'i-tabler-sun'
  },
  {
    id: 'appearance:dark',
    label: 'Appearance: Dark Mode',
    category: 'General',
    icon: 'i-tabler-moon'
  },
  {
    id: 'appearance:system',
    label: 'Appearance: System Mode',
    category: 'General',
    icon: 'i-tabler-device-desktop'
  },
  {
    id: 'appearance:toggle',
    label: 'Appearance: Toggle Light/Dark',
    category: 'General',
    icon: 'i-tabler-sun-moon'
  },
  {
    id: 'theme:toggle-system-accent',
    label: 'Theme: Toggle System Accent Color',
    category: 'General',
    icon: 'i-tabler-droplet'
  },
  {
    id: polishCommandId('depth'),
    label: 'Theme: Toggle Depth Polish',
    category: 'General',
    icon: 'i-tabler-stack-2'
  },
  {
    id: polishCommandId('sheen'),
    label: 'Theme: Toggle Sheen Polish',
    category: 'General',
    icon: 'i-tabler-sparkles'
  },
  {
    id: polishCommandId('glass'),
    label: 'Theme: Toggle Glass Polish',
    category: 'General',
    icon: 'i-tabler-layout-navbar'
  },
  {
    id: 'theme:open-editor',
    label: 'Theme: Open Theme Editor',
    category: 'General',
    icon: 'i-tabler-palette',
    aliases: ['customize theme', 'theme tokens', 'theme studio', 'appearance']
  },
  {
    id: 'theme:import',
    label: 'Theme: Import Theme File',
    category: 'General',
    icon: 'i-tabler-upload'
  },
  {
    id: 'theme:export',
    label: 'Theme: Export Active Theme',
    category: 'General',
    icon: 'i-tabler-download'
  },
  {
    id: 'theme:disable-custom-css',
    label: 'Theme: Disable Custom CSS (Safe Mode)',
    category: 'General',
    icon: 'i-tabler-shield-off',
    aliases: ['safe mode', 'reset custom css', 'disable custom css', 'custom css']
  },
  ...BUILT_IN_THEMES.map((theme): CommandSeed => ({
    id: themeCommandId(theme.id),
    label: `Theme: ${theme.label}`,
    category: 'General',
    icon: 'i-tabler-palette'
  })),
  ...DARK_SURFACES.map((surface): CommandSeed => ({
    id: darkSurfaceCommandId(surface),
    label: `Theme: ${DARK_SURFACE_LABELS[surface]} Dark Surfaces`,
    category: 'General',
    icon: surface === 'oled' ? 'i-tabler-circle' : 'i-tabler-moon-stars'
  })),
  ...HUB_BACKDROP_STYLES.map((style): CommandSeed => ({
    id: hubBackdropCommandId(style),
    label: `Theme: ${HUB_BACKDROP_LABELS[style]} Hub Backdrop`,
    category: 'General',
    icon: HUB_BACKDROP_ICONS[style]
  })),
  ...PANEL_SPACINGS.map((spacing): CommandSeed => ({
    id: panelSpacingCommandId(spacing.id),
    label: `Panel Spacing: ${spacing.label}`,
    category: 'General',
    icon: 'i-tabler-space'
  }))
]

/** Palette command selecting a built-in theme. */
export function themeCommandId(themeId: string): string {
  return `theme:set-${themeId}`
}

/** Palette command selecting a dark-surface depth. */
export function darkSurfaceCommandId(surface: DarkSurface): string {
  return `theme:surface-${surface}`
}

/** Palette command selecting the Hub background branding style. */
export function hubBackdropCommandId(style: HubBackdropStyle): string {
  return `theme:hub-backdrop-${style}`
}

export type PolishLayerId = 'depth' | 'sheen' | 'glass'

/** Palette command toggling a UI 2.0 Polish layer (spec-themes-2 TH5). */
export function polishCommandId(layer: PolishLayerId): string {
  return `theme:toggle-polish-${layer}`
}

/** Palette command applying a Panel spacing preset (spec-spaced-panels §5.9). */
export function panelSpacingCommandId(spacing: PanelSpacing): string {
  return `theme:spacing-${spacing}`
}

// ---------------------------------------------------------------------------
// Onboarding command seeds — palette-only
// ---------------------------------------------------------------------------

const ONBOARDING_SEEDS: CommandSeed[] = [
  {
    id: 'onboarding:start',
    label: 'Run Setup Wizard',
    category: 'General',
    icon: 'i-tabler-bolt'
  },
  {
    id: 'onboarding:feature-tour',
    label: 'Start Feature Tour',
    category: 'General',
    icon: 'i-tabler-compass'
  }
]

// ---------------------------------------------------------------------------
// Experience mode command seeds — palette-only (WS24-6)
// ---------------------------------------------------------------------------

/** Palette command switching to an experience mode (through the summary modal). */
export function modeCommandId(mode: ExperienceMode): string {
  return `experience:switch-${mode}`
}

const EXPERIENCE_MODE_SEEDS: CommandSeed[] = [
  ...MODE_ORDER.map((mode): CommandSeed => ({
    id: modeCommandId(mode),
    label: `Switch Experience Mode: ${EXPERIENCE_MODE_COPY[mode].label}…`,
    category: 'General',
    icon: EXPERIENCE_MODE_COPY[mode].icon
  })),
  {
    id: 'experience:show-customized',
    label: 'Show Customized Settings',
    category: 'General',
    icon: 'i-tabler-adjustments-horizontal'
  }
]

// ---------------------------------------------------------------------------
// Combined seed registry
// ---------------------------------------------------------------------------

const BUG_REPORT_SEEDS: CommandSeed[] = [
  {
    id: 'bugReport.open',
    label: 'Report a Bug',
    category: 'General',
    icon: 'i-tabler-bug'
  }
]

export const COMMAND_SEED: CommandSeed[] = [
  ...buildCommandSeed(),
  ...BUG_REPORT_SEEDS,
  ...FOCUS_PANEL_SEEDS,
  ...PANEL_PICKER_SEEDS,
  ...PRESET_SEEDS,
  ...MODE_SEEDS,
  ...CONTEXT_SEEDS,
  ...BROWSER_SEEDS,
  ...EXPLORER_SEEDS,
  ...WORKSPACE_SEEDS,
  ...AGENT_SEEDS,
  ...CHAT_SEEDS,
  ...INSIGHTS_SEEDS,
  ...GIT_SEEDS,
  ...TERMINAL_SEEDS,
  ...KANBAN_SEEDS,
  ...WIKI_SEEDS,
  ...PROSE_SEEDS,
  ...ARTIFACT_SEEDS,
  ...SETTINGS_SEEDS,
  ...WIDGET_SEEDS,
  ...APPEARANCE_SEEDS,
  ...ONBOARDING_SEEDS,
  ...EXPERIENCE_MODE_SEEDS
]

// ---------------------------------------------------------------------------
// Command → ShortcutAction mapping
// Maps command IDs (which use colon namespace convention) to the corresponding
// ShortcutAction keys (dot namespace convention) so the command registry can
// resolve and display the user's current binding for each command.
// ---------------------------------------------------------------------------

export const COMMAND_SHORTCUT_MAP: Partial<Record<string, ShortcutAction>> = {
  // Spaces (registered at runtime from the Spaces menu, useSpacesCommands)
  'spaces:hub': 'spaces.goToHub',
  'spaces:back': 'spaces.backToLast',
  'spaces:toggle-strip': 'spaces.toggleStrip',
  'spaces:suspend': 'spaces.suspendSpace',
  'spaces:close': 'spaces.closeSpace',
  // Terminal
  'terminal:new-panel': 'terminal.newPanel',
  // File / Go menus
  'file:open': 'project.open',
  'go:file': 'commandPalette.fileSearch',
  // Panel toggles (View menu)
  'view:explorer': 'fileExplorer.toggle',
  'view:agents': 'agents.toggle',
  'view:terminal': 'terminal.toggle',
  'view:checks': 'checks.toggle',
  'view:prose': 'prose.toggle',
  'view:git': 'git.toggle',
  'view:history': 'history.toggle',
  'view:editor': 'editor.toggle',
  'view:preview': 'preview.toggle',
  'view:insights': 'insights.toggle',
  'view:settings': 'settings.toggle',
  // Workspace
  'workspace:add-folder': 'workspace.addFolder',
  // Editor commands (Go / Edit menus + CodeMirror command registry)
  'go:definition': 'editor.goToDefinition',
  'go:references': 'editor.findReferences',
  'go:line': 'editor.gotoLine',
  'go:symbol': 'editor.goToSymbol',
  'edit:find': 'editor.find',
  'edit:replace': 'editor.replace',
  'editor.findNext': 'editor.findNext',
  'editor.findPrevious': 'editor.findPrevious',
  'editor.selectNextOccurrence': 'editor.selectNextOccurrence',
  'editor.selectAllOccurrences': 'editor.selectAllOccurrences',
  'editor.addCursorAbove': 'editor.addCursorAbove',
  'editor.addCursorBelow': 'editor.addCursorBelow',
  'editor.moveLineUp': 'editor.moveLineUp',
  'editor.moveLineDown': 'editor.moveLineDown',
  'editor.copyLineUp': 'editor.copyLineUp',
  'editor.copyLineDown': 'editor.copyLineDown',
  'editor.toggleComment': 'editor.toggleComment',
  'editor.indentMore': 'editor.indentMore',
  'editor.indentLess': 'editor.indentLess',
  'editor.transformUppercase': 'editor.transformUppercase',
  'editor.transformLowercase': 'editor.transformLowercase',
  'editor.transformTitleCase': 'editor.transformTitleCase',
  'editor.fold': 'editor.fold',
  'editor.unfold': 'editor.unfold',
  'editor.foldAll': 'editor.foldAll',
  'editor.unfoldAll': 'editor.unfoldAll',
  'editor.formatDocument': 'editor.formatDocument',
  'editor.nextChange': 'editor.nextChange',
  'editor.previousChange': 'editor.previousChange',
  'editor.acceptChange': 'editor.acceptChange',
  'editor.revertChange': 'editor.revertChange',
  'editor.acceptAllChanges': 'editor.acceptAllChanges',
  'editor.revertAllChanges': 'editor.revertAllChanges',
  'editor.toggleDiffLayout': 'editor.toggleDiffLayout',
  'editor.toggleWordWrap': 'editor.toggleWordWrap',
  'editor.toggleLanguageServer': 'editor.toggleLanguageServer',
  'settings:open-mcp': 'settings.openMcp',
  'bugReport.open': 'bugReport.open',
  'appearance:toggle': 'appearance.toggleColorMode',
  'settings:open-noctalia': 'appearance.noctaliaSettings',
  'widgets:install': 'widgets.install',
  'widgets:reload': 'widgets.reload',
  'widgets:open-folder': 'widgets.openFolder',
  'widgets:toggle-dev-mode': 'widgets.toggleDevMode',
  'widgets:restart-backend': 'widgets.restartBackend',
  // Kanban
  'kanban:new-card': 'kanban.newCard',
  'kanban:open-scope-deck': 'kanban.openScopeDeck',
  'kanban:filter': 'kanban.filter',
  'kanban:toggle-view-mode': 'kanban.toggleViewMode',
  'kanban:toggle-group-by-workstream': 'kanban.toggleGroupByWorkstream',
  'kanban:toggle-inspector-mode': 'kanban.toggleInspectorMode',
  'kanban:prev-card': 'kanban.prevCard',
  'kanban:next-card': 'kanban.nextCard',
  'kanban:manage-workstreams': 'kanban.manageWorkstreams',
  'kanban:move-card-up': 'kanban.moveCardUp',
  'kanban:move-card-down': 'kanban.moveCardDown',
  'kanban:move-card-left': 'kanban.moveCardLeft',
  'kanban:move-card-right': 'kanban.moveCardRight',
  'kanban:rename-card': 'kanban.renameCard',
  'checks:run': 'checks.run',
  // Wiki
  'wiki:back': 'wiki.back',
  'wiki:forward': 'wiki.forward',
  // Prose
  'prose:toggle-source': 'prose.toggleSource',
  'prose:search': 'prose.search',
  // Artifacts
  'artifact:open-latest': 'artifacts.openLatest',
  'artifact:refine': 'artifacts.refine',
  'artifact:open-scope-deck': 'artifacts.openScopeDeck',
  'editor:open-scope-deck': 'editor.openScopeDeck',
  'media:open-scope-deck': 'media.openScopeDeck',
  'wiki:open-scope-deck': 'wiki.openScopeDeck',
  // Panel navigation (Go menu)
  'panel:nextTab': 'panel.nextTab',
  'panel:previousTab': 'panel.previousTab',
  'panel:nextGroup': 'panel.nextGroup',
  'panel:previousGroup': 'panel.previousGroup',
  'panel:add-to-group': 'panel.addToGroup',
  // Layout presets
  'layout:preset-orchestration': 'preset.orchestration',
  'layout:preset-minimal': 'preset.minimal',
  'layout:preset-writing': 'preset.writing',
  'layout:preset-designer': 'preset.designer',
  'layout:preset-agentic': 'preset.agentic',
  'layout:reset-preset': 'preset.reset',
  'layout:toggle-mode': 'layout.toggleMode',
  // Context cards
  'context:clear-all': 'contextCards.clearAll',
  'context:pin-selection': 'contextCards.pinSelection',
  // Preview
  'preview:reload': 'preview.reload',
  'preview:toggle-picker': 'preview.togglePicker',
  'preview:toggle-screenshot-capture': 'preview.toggleCapture',
  'preview:zoom-in': 'preview.zoomIn',
  'preview:zoom-out': 'preview.zoomOut',
  'preview:zoom-reset': 'preview.zoomReset',
  'browser:new-tab': 'browser.newTab',
  'browser:close-tab': 'browser.closeTab',
  'browser:toggle-annotate-mode': 'browser.toggleAnnotateMode',
  // Explorer
  'explorer:toggle-ignored-files': 'explorer.toggleIgnoredFiles',
  'explorer:rename': 'explorer.rename',
  'explorer:new-file': 'explorer.newFile',
  'explorer:new-folder': 'explorer.newFolder',
  'explorer:collapse-all': 'explorer.collapseAll',
  'explorer:refresh': 'explorer.refresh',
  'explorer:find-in-files': 'explorer.findInFiles',
  'explorer:reveal-active': 'explorer.revealActive',
  'explorer:delete': 'explorer.delete',
  'picker:open': 'projectPicker.open',
  // Chat permissions
  'chat:permission-allow': 'chat.permission.allow',
  'chat:permission-allow-always': 'chat.permission.allowAlways',
  'chat:permission-deny': 'chat.permission.deny',
  'chat:permission-cycle-mode': 'chat.permissionMode.cycle',
  'chat:select-agent': 'chat.agent.select',
  'chat:attach': 'chat.attach',
  'chat:spin-off': 'chat.spinOff',
  'chat:effort-increase': 'chat.effort.increase',
  'chat:effort-decrease': 'chat.effort.decrease',
  'chat:toggle-fafo': 'chat.fafo.toggle',
  'chat:speak-last': 'chat.speech.speakMessage',
  'chat:stop-speech': 'chat.speech.stop',
  'chat:toggle-dictation': 'chat.speech.dictate',
  'chat:push-queued': 'chat.queue.pushNext',
  'chat:stop-turn': 'chat.stopTurn',
  'chat:stop-delegates': 'chat.stopDelegates',
  'chat:run-delegates-again': 'chat.runDelegatesAgain',
  'chat:continue-turn': 'chat.continueTurn',
  'chat:rolodex-next': 'chat.rolodex.next',
  'chat:rolodex-previous': 'chat.rolodex.previous',
  // Git
  'git:pull': 'git.pull',
  'git:push': 'git.push',
  'git:fetch': 'git.fetch',
  'git:commit': 'git.commit',
  'git:create-branch': 'git.createBranch',
  'git:checkout-branch': 'git.checkoutBranch',
  'git:merge': 'git.merge',
  'git:rebase': 'git.rebase',
  'git:stash': 'git.stash',
  'git:stash-pop': 'git.stashPop',
  'git:discard-all': 'git.discardAll'
}

/**
 * Inverse of `COMMAND_SHORTCUT_MAP` (`ShortcutAction` → palette command ID).
 * Used by the generic command-registry fallback in `useAppShortcuts` so any
 * shortcut action with a palette command executes when bound.
 */
export const SHORTCUT_COMMAND_MAP: Partial<Record<ShortcutAction, string>> = Object.fromEntries(
  Object.entries(COMMAND_SHORTCUT_MAP).map(([commandId, action]) => [action, commandId])
) as Partial<Record<ShortcutAction, string>>
