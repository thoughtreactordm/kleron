/**
 * App UI scale as Chromium page zoom, owned by the main process.
 *
 * `appearance.uiScale` used to be a CSS `zoom` on `<html>`. Under CSS zoom,
 * `getBoundingClientRect` reports zoomed viewport coordinates, and Floating UI
 * (behind every Reka/Nuxt UI dropdown, popover, tooltip and menu) writes those
 * straight back as a `translate()` *inside* the zoomed root — so the offset was
 * zoomed twice. At 130% an anchor at x=520 put its menu at x=676 (probe-
 * verified), far enough at the edges to push menus off screen.
 *
 * Page zoom scales the whole coordinate space consistently, so positioning,
 * hit-testing, CodeMirror and xterm all agree. The one consumer that crosses
 * the CSS-px boundary is a `WebContentsView` overlay, whose `setBounds` takes
 * window DIP; `PreviewSessionManager` scales by the host zoom for that.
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
 * Hold a window at the app scale. Re-applied after every load (a reload keeps
 * the per-host value, but a first launch after changing it elsewhere may not),
 * and after any zoom the app did not make — Ctrl+wheel, or a default menu
 * role — so the scale only ever moves through the setting.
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
