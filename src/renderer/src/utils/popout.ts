/**
 * Pop-out window helpers. A pop-out renderer boots with ?popout=<panelId> in its URL (set in
 * main.ts) and mounts PopoutShell around one panel. These read that marker so shared UI, like the
 * command palette, can adapt.
 */

import { panelKind } from '@shared/panelId'

function locationSearch(): string {
  return typeof window !== 'undefined' && window.location ? window.location.search : ''
}

/** True when this renderer is a popped-out single-panel window. */
export function isPopoutWindow(): boolean {
  return new URLSearchParams(locationSearch()).has('popout')
}

/**
 * The metadata id of the panel this pop-out hosts (e.g. `editor`, `terminal`),
 * with any per-instance suffix (`editor-2`) stripped, or null in the main window.
 * Mirrors `PopoutShell`'s `metaId` derivation.
 */
export function popoutHostPanelId(): string | null {
  const raw = new URLSearchParams(locationSearch()).get('popout')
  if (!raw) return null
  return panelKind(raw)
}
