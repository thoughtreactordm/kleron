/**
 * The Spaces menu (spec-hub, Spaces menu; H20). The renderer builds one model
 * from the registry and the attention feed: it renders it as the menu bar's
 * Spaces menu on Windows and Linux, and sends it to main on macOS, which builds
 * the native Spaces menu after Go. Either way a pick comes back as one of these
 * actions, so both menus share one set of handlers (`menu:execute` on macOS).
 */

/**
 * Go to the Hub, go back to the last space, show or hide the strip (or fold
 * the column), suspend or close the space you are in (H24), or enter a space.
 */
export type SpacesMenuAction =
  | 'spaces:hub'
  | 'spaces:back'
  | 'spaces:toggle-strip'
  | 'spaces:suspend'
  | 'spaces:close'
  | `spaces:enter:${string}`

const FIXED_ACTIONS: ReadonlySet<string> = new Set([
  'spaces:hub',
  'spaces:back',
  'spaces:toggle-strip',
  'spaces:suspend',
  'spaces:close'
])

export function isSpacesMenuAction(action: string): action is SpacesMenuAction {
  return FIXED_ACTIONS.has(action) || action.startsWith('spaces:enter:')
}

export function enterSpaceAction(id: string): SpacesMenuAction {
  return `spaces:enter:${id}`
}

/** The space an enter action names; null for the other actions. */
export function spaceIdOf(action: SpacesMenuAction): string | null {
  return action.startsWith('spaces:enter:') ? action.slice('spaces:enter:'.length) : null
}

/**
 * What an item is, so each surface can draw it its own way: icons and colours
 * in the renderer, a check mark natively.
 */
export type SpacesMenuItemKind =
  | 'hub'
  | 'back'
  | 'strip'
  | 'current'
  | 'needs-you'
  | 'running'
  | 'idle'
  | 'pinned'
  | 'suspended'
  | 'suspend'
  | 'close'

export interface SpacesMenuItem {
  label: string
  action: SpacesMenuAction
  kind: SpacesMenuItemKind
  /** a space's location when it isn't local: `SSH homelab.local` */
  suffix?: string
  /** the resolved binding (`ctrl_alt_j`) for the fixed items, when bound */
  shortcut?: string
}

export interface SpacesMenuSection {
  /** heading: Needs you, Open, Pinned, Suspended; none for the first and last sections */
  label?: string
  items: SpacesMenuItem[]
}

export interface SpacesMenuModel {
  /** other live spaces that need you: the trigger's badge */
  count: number
  sections: SpacesMenuSection[]
}

/** Where the menu can't carry a badge (the collapsed menu, macOS): `Spaces (2)`. */
export function spacesMenuTitle(count: number): string {
  return count ? `Spaces (${count})` : 'Spaces'
}

/**
 * The palette's Spaces commands, read off the same model so they match the
 * menu: Go to Hub, Back to <space>, the strip toggle with the menu's label,
 * Suspend Space and Close Space, and Switch to Space: <name> for every live,
 * pinned or suspended space but the current one. Ids are the menu actions;
 * Back's is `spaces:back` whichever space it returns to, so its shortcut shows.
 */
export interface SpacesPaletteCommand {
  id: string
  label: string
  action: SpacesMenuAction
  kind: SpacesMenuItemKind
}

export const SPACES_BACK_COMMAND_ID = 'spaces:back'

export function spacesPaletteCommands(model: SpacesMenuModel): SpacesPaletteCommand[] {
  return model.sections.flatMap((section) =>
    section.items.flatMap((item): SpacesPaletteCommand[] => {
      if (item.kind === 'current') return []
      const base = { action: item.action, kind: item.kind }
      if (item.kind === 'back') return [{ ...base, id: SPACES_BACK_COMMAND_ID, label: item.label }]
      if (FIXED_ACTIONS.has(item.action)) {
        return [{ ...base, id: item.action, label: item.label }]
      }
      const name = item.suffix ? `${item.label} (${item.suffix})` : item.label
      return [{ ...base, id: item.action, label: `Switch to Space: ${name}` }]
    })
  )
}
