/**
 * The Spaces menu (spec-hub, Spaces menu; H20). The renderer builds one model
 * from the registry and the attention feed: it renders it as the menu bar's
 * Spaces menu on Windows and Linux, and sends it to main on macOS, which builds
 * the native Spaces menu after Go. Either way a pick comes back as one of these
 * actions, so both menus share one set of handlers (`menu:execute` on macOS).
 */

/** Go to the Hub, show or hide the strip (or fold the column), or enter a space. */
export type SpacesMenuAction = 'spaces:hub' | 'spaces:toggle-strip' | `spaces:enter:${string}`

export function isSpacesMenuAction(action: string): action is SpacesMenuAction {
  return (
    action === 'spaces:hub' ||
    action === 'spaces:toggle-strip' ||
    action.startsWith('spaces:enter:')
  )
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

export interface SpacesMenuItem {
  label: string
  action: SpacesMenuAction
  kind: SpacesMenuItemKind
  /** a space's location when it isn't local: `SSH homelab.local` */
  suffix?: string
}

export interface SpacesMenuSection {
  /** heading: Needs you, Open, Pinned; none for the first section */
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
