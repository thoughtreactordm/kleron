/**
 * Pure data with no Vue, Electron or Node APIs: the main process builds the macOS native menu from
 * it, and the renderer builds the in-app menu on Windows and Linux.
 */

import type { EditCommand } from './contextMenu'

/**
 * Palette commands a menu leaf runs as-is. Their handlers are registered by the
 * palette composables (useAgentCommands, usePanelCommands, …), so the menu
 * dispatches through the command registry and the palette does not seed them
 * a second time.
 */
export const PALETTE_COMMAND_ACTIONS = [
  'chat:select-agent',
  'chat:stop-turn',
  'chat:stop-background-tasks',
  'chat:stop-delegates',
  'chat:run-delegates-again',
  'chat:permission-cycle-mode',
  'chat:effort-increase',
  'chat:effort-decrease',
  'agents:next-routing-profile',
  'agents:toggle-delegator-routing',
  'agents:bridge-status',
  'onboarding:feature-tour',
  'onboarding:start',
  'settings:open-shortcuts',
  'bugReport.open'
] as const

export type PaletteCommandAction = (typeof PALETTE_COMMAND_ACTIONS)[number]

export function isPaletteCommandAction(action: string): action is PaletteCommandAction {
  return (PALETTE_COMMAND_ACTIONS as readonly string[]).includes(action)
}

/** Actions whose handler the menu owns (TopMenu's handler map). */
export type MenuOwnedActionId =
  | 'file:open'
  | 'file:openRecent'
  | 'file:save'
  | 'file:saveAll'
  | 'file:saveWorkspaceAs'
  | 'file:openWorkspace'
  | 'file:close'
  | 'edit:undo'
  | 'edit:redo'
  | 'edit:cut'
  | 'edit:copy'
  | 'edit:paste'
  | 'edit:selectAll'
  | 'edit:find'
  | 'edit:replace'
  | 'view:commandPalette'
  | 'view:explorer'
  | 'view:agents'
  | 'view:terminal'
  | 'view:checks'
  | 'view:chat'
  | 'view:prose'
  | 'view:git'
  | 'view:history'
  | 'view:editor'
  | 'view:preview'
  | 'view:insights'
  | 'view:wellbeing'
  | 'view:settings'
  | 'view:zoomIn'
  | 'view:zoomOut'
  | 'view:zoomReset'
  | 'go:file'
  | 'go:definition'
  | 'go:references'
  | 'go:symbol'
  | 'go:line'
  | 'panel:nextTab'
  | 'panel:previousTab'
  | 'panel:nextGroup'
  | 'panel:previousGroup'
  | 'agent:newChat'
  | 'help:about'
  | 'help:openSource'

export type MenuActionId = MenuOwnedActionId | PaletteCommandAction

export interface MenuSchemaLeaf {
  label: string
  action: MenuActionId
  kbds?: string[]
  /** Statically always disabled (e.g. not-yet-implemented items). */
  disabled?: true
  /** Disabled at runtime when there is no open project. Renderer handles this; native menu leaves it enabled. */
  disabledWhen?: 'noProject'
  /** Renderer expands this into a dynamic submenu; native menu skips the item. */
  dynamic?: 'recentProjects'
  /**
   * Chromium edit command. The native macOS menu uses it as the item's role;
   * the renderer runs it against the element focused before the menu opened.
   */
  role?: EditCommand
  /** Not seeded into the command palette (acts on focus the palette itself holds). */
  paletteHidden?: true
}

export type MenuSchemaSection = MenuSchemaLeaf[]

export interface MenuSchemaGroup {
  label: string
  /** Each inner array is a section separated by a divider. */
  sections: MenuSchemaSection[]
}

export const menuSchema: MenuSchemaGroup[] = [
  {
    label: 'File',
    sections: [
      [
        { label: 'Open Folder…', action: 'file:open', kbds: ['ctrl', 'o'] },
        {
          label: 'Open Recent…',
          action: 'file:openRecent',
          dynamic: 'recentProjects',
          paletteHidden: true
        }
      ],
      [
        { label: 'Open Workspace…', action: 'file:openWorkspace' },
        {
          label: 'Save Workspace As…',
          action: 'file:saveWorkspaceAs',
          disabledWhen: 'noProject'
        }
      ],
      [
        { label: 'Save', action: 'file:save', kbds: ['ctrl', 's'], disabledWhen: 'noProject' },
        {
          label: 'Save All',
          action: 'file:saveAll',
          kbds: ['ctrl', 'shift', 's'],
          disabledWhen: 'noProject'
        }
      ],
      [{ label: 'Close Project', action: 'file:close', disabledWhen: 'noProject' }]
    ]
  },
  {
    label: 'Edit',
    sections: [
      [
        {
          label: 'Undo',
          action: 'edit:undo',
          role: 'undo',
          kbds: ['ctrl', 'z'],
          paletteHidden: true
        },
        {
          label: 'Redo',
          action: 'edit:redo',
          role: 'redo',
          kbds: ['ctrl', 'shift', 'z'],
          paletteHidden: true
        }
      ],
      [
        { label: 'Cut', action: 'edit:cut', role: 'cut', kbds: ['ctrl', 'x'], paletteHidden: true },
        {
          label: 'Copy',
          action: 'edit:copy',
          role: 'copy',
          kbds: ['ctrl', 'c'],
          paletteHidden: true
        },
        {
          label: 'Paste',
          action: 'edit:paste',
          role: 'paste',
          kbds: ['ctrl', 'v'],
          paletteHidden: true
        },
        {
          label: 'Select All',
          action: 'edit:selectAll',
          role: 'selectAll',
          kbds: ['ctrl', 'a'],
          paletteHidden: true
        }
      ],
      [
        { label: 'Find…', action: 'edit:find', kbds: ['ctrl', 'f'] },
        { label: 'Replace…', action: 'edit:replace', kbds: ['ctrl', 'h'] }
      ]
    ]
  },
  {
    label: 'View',
    sections: [
      [
        {
          label: 'Command Palette…',
          action: 'view:commandPalette',
          kbds: ['ctrl', 'shift', 'p'],
          paletteHidden: true
        }
      ],
      [
        { label: 'File Explorer', action: 'view:explorer', kbds: ['ctrl', 'shift', 'e'] },
        { label: 'Agents Panel', action: 'view:agents', kbds: ['ctrl', 'shift', 't'] },
        { label: 'Terminal Panel', action: 'view:terminal', kbds: ['ctrl', '`'] },
        { label: 'Checks Panel', action: 'view:checks', kbds: ['ctrl', 'shift', 'y'] },
        { label: 'Chat Panel', action: 'view:chat' },
        { label: 'Prose Panel', action: 'view:prose', kbds: ['ctrl', 'shift', 'm'] },
        { label: 'Git Panel', action: 'view:git', kbds: ['ctrl', 'shift', 'g'] },
        { label: 'History Panel', action: 'view:history', kbds: ['ctrl', 'shift', 'h'] },
        { label: 'Editor Panel', action: 'view:editor', kbds: ['ctrl', 'shift', 'd'] },
        { label: 'Browser Panel', action: 'view:preview', kbds: ['ctrl', 'shift', 'v'] },
        { label: 'Insights Panel', action: 'view:insights', kbds: ['ctrl', 'shift', 'i'] },
        { label: 'Wellbeing Panel', action: 'view:wellbeing' }
      ],
      [
        // UI scale (appearance.uiScale). The key events are intercepted in
        // main (WindowManager) and dispatched as menu actions so Chromium's
        // own page zoom never runs on the app window.
        { label: 'Zoom In', action: 'view:zoomIn', kbds: ['ctrl', '='] },
        { label: 'Zoom Out', action: 'view:zoomOut', kbds: ['ctrl', '-'] },
        { label: 'Reset Zoom', action: 'view:zoomReset', kbds: ['ctrl', '0'] }
      ],
      [{ label: 'Settings', action: 'view:settings', kbds: ['ctrl', ','] }]
    ]
  },
  {
    label: 'Go',
    sections: [
      [
        {
          label: 'Go to File…',
          action: 'go:file',
          kbds: ['ctrl', 'p'],
          disabledWhen: 'noProject'
        }
      ],
      [
        // No F12 kbd hints: the main process binds F12 (any modifier) to toggle
        // DevTools (WindowManager), so F12 / Shift+F12 can't reach the editor.
        // Definition is reachable via Ctrl+Click and the right-click menu.
        { label: 'Go to Definition', action: 'go:definition' },
        { label: 'Find All References', action: 'go:references' },
        { label: 'Go to Symbol…', action: 'go:symbol', kbds: ['ctrl', 'shift', 'o'] },
        { label: 'Go to Line…', action: 'go:line', kbds: ['ctrl', 'g'] }
      ],
      [
        { label: 'Next Tab', action: 'panel:nextTab', kbds: ['ctrl', 'shift', ']'] },
        { label: 'Previous Tab', action: 'panel:previousTab', kbds: ['ctrl', 'shift', '['] },
        { label: 'Next Group', action: 'panel:nextGroup', kbds: ['ctrl', 'alt', ']'] },
        { label: 'Previous Group', action: 'panel:previousGroup', kbds: ['ctrl', 'alt', '['] }
      ]
    ]
  },
  {
    label: 'Agent',
    sections: [
      [
        { label: 'New Chat', action: 'agent:newChat', disabledWhen: 'noProject' },
        {
          label: 'Select Agent…',
          action: 'chat:select-agent',
          kbds: ['ctrl', 'alt', 'e'],
          disabledWhen: 'noProject'
        },
        // No Escape hint: as a native macOS accelerator it would swallow Escape app-wide.
        { label: 'Stop Turn', action: 'chat:stop-turn', disabledWhen: 'noProject' }
      ],
      [
        {
          label: 'Cycle Permission Mode',
          action: 'chat:permission-cycle-mode',
          kbds: ['ctrl', 'alt', 'm'],
          disabledWhen: 'noProject'
        },
        {
          label: 'Increase Effort',
          action: 'chat:effort-increase',
          kbds: ['ctrl', 'alt', 'arrowup'],
          disabledWhen: 'noProject'
        },
        {
          label: 'Decrease Effort',
          action: 'chat:effort-decrease',
          kbds: ['ctrl', 'alt', 'arrowdown'],
          disabledWhen: 'noProject'
        }
      ],
      [
        { label: 'Toggle Smart Routing', action: 'agents:toggle-delegator-routing' },
        { label: 'Switch Routing Profile', action: 'agents:next-routing-profile' }
      ],
      [{ label: 'Kleron Bridge Status', action: 'agents:bridge-status' }]
    ]
  },
  {
    label: 'Help',
    sections: [
      [
        { label: 'Feature Tour', action: 'onboarding:feature-tour' },
        { label: 'First-Run Setup…', action: 'onboarding:start' },
        { label: 'Keyboard Shortcuts', action: 'settings:open-shortcuts' }
      ],
      [{ label: 'Report a Bug…', action: 'bugReport.open' }],
      [
        { label: 'About…', action: 'help:about' },
        { label: 'Open Source', action: 'help:openSource' }
      ]
    ]
  }
]
