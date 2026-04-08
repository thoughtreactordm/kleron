// =============================================================================
// Builder Mode — Spike 1
// =============================================================================
// Goal: prove the core architectural primitive of Phase X — Builder Mode.
//   1. Mount a WebContentsView as a child of the main window's contentView
//   2. Load an arbitrary URL into it
//   3. Attach the Chrome DevTools Protocol via webContents.debugger
//   4. Round-trip a Page.captureScreenshot back to the renderer (and to disk)
//   5. Unmount cleanly
//
// This is throwaway code. It exists to de-risk the assumptions in the Phase X
// design charter (§3.3 process topology, §V1 preview session, §V3 CDP bridge).
// Every step is logged so the spike report can capture exactly what worked,
// what failed, and what surprised us. Do not reuse this verbatim in production
// — V1/V3 will design proper lifecycle, multi-session, and security models.
// =============================================================================

import { app, BrowserWindow, WebContentsView } from 'electron'
import * as fs from 'fs'
import * as path from 'path'

interface SpikeNote {
  step: string
  ok: boolean
  detail?: string
}

let view: WebContentsView | null = null
let parentWindow: BrowserWindow | null = null
const notes: SpikeNote[] = []

function note(step: string, ok: boolean, detail?: string): void {
  notes.push({ step, ok, detail })
  // eslint-disable-next-line no-console
  console.log(`[builder-spike] ${ok ? '✓' : '✗'} ${step}${detail ? ` — ${detail}` : ''}`)
}

function snapshotNotes(): SpikeNote[] {
  return notes.map((n) => ({ ...n }))
}

export async function mountPreview(
  window: BrowserWindow,
  url: string
): Promise<{ ok: boolean; notes: SpikeNote[] }> {
  notes.length = 0
  parentWindow = window

  // If a previous mount is still alive, tear it down first.
  if (view) {
    try {
      window.contentView.removeChildView(view)
    } catch {
      // Ignore — may already be detached
    }
    view = null
  }

  try {
    view = new WebContentsView({
      webPreferences: {
        // Preview hosts the user's untrusted dev server. Sandbox + isolation on.
        // Do NOT pass the AllUrBase preload here — the preview must not be able
        // to call into the host app.
        sandbox: true,
        contextIsolation: true
      }
    })
    note('create WebContentsView', true)
  } catch (e) {
    note('create WebContentsView', false, String(e))
    return { ok: false, notes: snapshotNotes() }
  }

  try {
    window.contentView.addChildView(view)
    note('contentView.addChildView', true)
  } catch (e) {
    note('contentView.addChildView', false, String(e))
    return { ok: false, notes: snapshotNotes() }
  }

  try {
    // Fixed overlay bounds — top-center of the main window, 900x600.
    // Big enough to clearly verify the embed visually, small enough to leave
    // the AllUrBase chrome partially visible underneath.
    view.setBounds({ x: 200, y: 120, width: 900, height: 600 })
    note('setBounds', true, '200,120 900x600')
  } catch (e) {
    note('setBounds', false, String(e))
  }

  try {
    await view.webContents.loadURL(url)
    note('loadURL', true, url)
  } catch (e) {
    note('loadURL', false, String(e))
    return { ok: false, notes: snapshotNotes() }
  }

  return { ok: true, notes: snapshotNotes() }
}

export async function captureScreenshot(): Promise<{
  ok: boolean
  savedPath?: string
  base64Length?: number
  notes: SpikeNote[]
}> {
  if (!view) {
    note('screenshot', false, 'no view mounted')
    return { ok: false, notes: snapshotNotes() }
  }

  try {
    if (!view.webContents.debugger.isAttached()) {
      view.webContents.debugger.attach('1.3')
      note('debugger.attach', true, 'protocol 1.3')
    } else {
      note('debugger.attach', true, 'already attached')
    }
  } catch (e) {
    note('debugger.attach', false, String(e))
    return { ok: false, notes: snapshotNotes() }
  }

  try {
    const result = (await view.webContents.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: false
    })) as { data: string }

    note('Page.captureScreenshot (CDP)', true, `${result.data.length} chars base64`)

    // Save to a known temp location so the user can open and verify visually.
    const tempDir = path.join(app.getPath('temp'), 'allurbase-spike')
    fs.mkdirSync(tempDir, { recursive: true })
    const savedPath = path.join(tempDir, `spike-screenshot-${Date.now()}.png`)
    fs.writeFileSync(savedPath, Buffer.from(result.data, 'base64'))
    note('write screenshot to disk', true, savedPath)

    return {
      ok: true,
      savedPath,
      base64Length: result.data.length,
      notes: snapshotNotes()
    }
  } catch (e) {
    note('Page.captureScreenshot (CDP)', false, String(e))
    return { ok: false, notes: snapshotNotes() }
  }
}

export function unmountPreview(): { ok: boolean; notes: SpikeNote[] } {
  if (!view) {
    // Nothing to unmount — return success quietly so this is safe to call
    // unconditionally from window-close / before-quit handlers.
    return { ok: true, notes: snapshotNotes() }
  }

  // Detach the debugger FIRST. An attached CDP session can prevent the
  // WebContents from being released, which is the smoking gun for "Electron
  // hangs on close" — the close handler runs but the debugger session keeps
  // the view's process alive and the main process waits forever for it.
  try {
    if (view.webContents && !view.webContents.isDestroyed()) {
      if (view.webContents.debugger.isAttached()) {
        view.webContents.debugger.detach()
        note('debugger.detach', true)
      }
    }
  } catch (e) {
    note('debugger.detach', false, String(e))
  }

  // Remove from the parent's contentView tree if the parent is still alive.
  // During app shutdown the parent window may already be destroyed; that's
  // fine — Electron will GC the orphaned view once the main process exits,
  // as long as we've already detached the debugger above.
  try {
    if (parentWindow && !parentWindow.isDestroyed()) {
      parentWindow.contentView.removeChildView(view)
      note('contentView.removeChildView', true)
    }
  } catch (e) {
    note('contentView.removeChildView', false, String(e))
  }

  // Explicitly close the WebContents. Without this, Electron sometimes keeps
  // the renderer process alive past window close, holding the parent's exit.
  try {
    if (view.webContents && !view.webContents.isDestroyed()) {
      view.webContents.close()
      note('webContents.close', true)
    }
  } catch (e) {
    note('webContents.close', false, String(e))
  }

  view = null
  parentWindow = null
  return { ok: true, notes: snapshotNotes() }
}
