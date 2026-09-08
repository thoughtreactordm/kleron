/**
 * Serializable menu schema shared between the main process (macOS native menu)
 * and the renderer (in-app UDropdownMenu on Windows/Linux).
 *
 * No Vue, no Electron, no Node APIs — pure data.
 */

export type MenuActionId =
  | 'file:new'
  | 'file:open'
  | 'file:openRecent'
  | 'file:save'
  | 'file:saveAll'
  | 'file:saveAs'
  | 'file:saveWorkspaceAs'
  | 'file:openWorkspace'
  | 'file:close'
  | 'edit:undo'
  | 'edit:redo'
  | 'edit:cut'
  | 'edit:copy'
  | 'edit:paste'
  | 'edit:find'
  | 'edit:replace'
  | 'view:explorer'
  | 'view:agents'
  | 'view:terminal'
  | 'view:chat'
  | 'view:markdown'
  | 'view:git'
  | 'view:editor'
  | 'view:preview'
  | 'view:insights'
  | 'view:wellbeing'
  | 'view:ouro'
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
  | 'help:about'
  | 'help:openSource'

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
        { label: 'New', action: 'file:new', kbds: ['ctrl', 'shift', 'n'] },
        { label: 'Open…', action: 'file:open', kbds: ['ctrl', 'o'] },
        { label: 'Open Recent…', action: 'file:openRecent', dynamic: 'recentProjects' }
      ],
      [
        { label: 'Save', action: 'file:save', kbds: ['ctrl', 's'], disabledWhen: 'noProject' },
        {
          label: 'Save All',
          action: 'file:saveAll',
          kbds: ['ctrl', 'shift', 's'],
          disabledWhen: 'noProject'
        },
        { label: 'Save As', action: 'file:saveAs', disabled: true }
      ],
      [
        {
          label: 'Save Workspace As…',
          action: 'file:saveWorkspaceAs',
          disabledWhen: 'noProject'
        },
        { label: 'Open Workspace…', action: 'file:openWorkspace' }
      ],
      [{ label: 'Close Project', action: 'file:close', disabledWhen: 'noProject' }]
    ]
  },
  {
    label: 'Edit',
    sections: [
      [
        { label: 'Undo', action: 'edit:undo', disabled: true },
        { label: 'Redo', action: 'edit:redo', disabled: true }
      ],
      [
        { label: 'Cut', action: 'edit:cut', disabled: true },
        { label: 'Copy', action: 'edit:copy', disabled: true },
        { label: 'Paste', action: 'edit:paste', disabled: true }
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
        { label: 'File Explorer', action: 'view:explorer', kbds: ['ctrl', 'shift', 'e'] },
        { label: 'Agents Panel', action: 'view:agents', kbds: ['ctrl', 'shift', 't'] },
        { label: 'Terminal Panel', action: 'view:terminal', kbds: ['ctrl', '`'] },
        { label: 'Chat Panel', action: 'view:chat' },
        { label: 'Markdown Panel', action: 'view:markdown', kbds: ['ctrl', 'shift', 'm'] },
        { label: 'Git Panel', action: 'view:git', kbds: ['ctrl', 'shift', 'g'] },
        { label: 'Editor Panel', action: 'view:editor', kbds: ['ctrl', 'shift', 'd'] },
        { label: 'Preview Panel', action: 'view:preview', kbds: ['ctrl', 'shift', 'v'] },
        { label: 'Insights Panel', action: 'view:insights', kbds: ['ctrl', 'shift', 'i'] },
        { label: 'Wellbeing Panel', action: 'view:wellbeing' },
        { label: 'Ouro Panel', action: 'view:ouro' }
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
        // No F12 kbd hints: the main process binds F12 (any modifier) to toggle
        // DevTools (WindowManager), so F12 / Shift+F12 can't reach the editor.
        // Definition is reachable via Ctrl+Click and the right-click menu.
        { label: 'Go to Definition', action: 'go:definition' },
        { label: 'Find All References', action: 'go:references' },
        { label: 'Go to Symbol…', action: 'go:symbol', kbds: ['ctrl', 'shift', 'o'] },
        { label: 'Go to Line…', action: 'go:line', kbds: ['ctrl', 'g'] }
      ],
      [{ label: 'Go to File…', action: 'go:file', disabled: true }],
      [
        { label: 'Next Tab', action: 'panel:nextTab', kbds: ['ctrl', 'PageDown'] },
        { label: 'Previous Tab', action: 'panel:previousTab', kbds: ['ctrl', 'PageUp'] },
        { label: 'Next Group', action: 'panel:nextGroup', kbds: ['alt', 'PageDown'] },
        { label: 'Previous Group', action: 'panel:previousGroup', kbds: ['alt', 'PageUp'] }
      ]
    ]
  },
  {
    label: 'Help',
    sections: [
      [
        { label: 'About…', action: 'help:about' },
        { label: 'Open Source', action: 'help:openSource' }
      ]
    ]
  }
]
