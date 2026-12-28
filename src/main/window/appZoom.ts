/**
 * App UI scale as Chromium page zoom. CSS `zoom` applied Floating UI offsets twice, pushing menus
 * off screen at 130%. Page zoom keeps positioning, hit-testing, CodeMirror and xterm consistent;
 * only a `WebContentsView` overlay, which takes DIP, scales by the host zoom.
 */

import type { BrowserWindow } from 'electron'
import { settingsService } from '../services/SettingsService'

const windows = new Set<BrowserWindow>()

/** The zoom factor the setting asks for, bounded to what Chromium accepts. */
export function appZoomFactor(): number {
  const scale = settingsService.get('appearance.uiScale')
  return typeof scale === 'number' && Number.isFinite(scale)
    ? Math.min(3, Math.max(0.25, scale))
    : 1
}

/** Apply the setting to one window. Returns true when the zoom changed. */
function apply(win: BrowserWindow): boolean {
  if (win.isDestroyed()) return false
  const wc = win.webContents
  const target = appZoomFactor()
  if (Math.abs(wc.getZoomFactor() - target) <= 0.001) return false
  wc.setZoomFactor(target)
  return true
}

/**
 * Holds a window at the app scale. Re-applied after every load (a first launch after a change
 * elsewhere may not keep the per-host value) and after any zoom the app did not make, such as
 * Ctrl+wheel.
 */
export function installAppZoom(win: BrowserWindow): void {
  windows.add(win)
  win.on('closed', () => windows.delete(win))
  win.webContents.on('did-finish-load', () => apply(win))
  win.webContents.on('zoom-changed', () => setImmediate(() => apply(win)))
  apply(win)
}

/**
 * Follow `appearance.uiScale` across every registered window. `onZoomChanged`
 * runs once per effective change, so overlays sized in DIP can re-place
 * themselves even when their CSS-px rect did not move.
 */
export function installAppZoomSync(onZoomChanged: () => void): void {
  settingsService.on('changed', () => {
    let changed = false
    for (const win of windows) changed = apply(win) || changed
    if (changed) onZoomChanged()
  })
}
