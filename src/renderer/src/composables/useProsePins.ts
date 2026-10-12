import { normalizeProseRelPath, type ProsePin, type ProseRef } from '@shared/prose'
import { useProseStore } from '@renderer/stores/prose'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useProsePanel } from './useProsePanel'
import { notifyError } from '@renderer/utils/notifyError'

function toPosix(p: string): string {
  return p.replace(/\\/g, '/')
}

/**
 * Translate between absolute paths and the navigator's `{ rootId, relPath }`
 * refs (spec D10), and pin folders from anywhere in the UI.
 */
export function useProsePins(): {
  refFor: (absPath: string) => ProseRef | null
  absPathOf: (ref: ProseRef) => string | null
  inPin: (absPath: string) => boolean
  pinLabel: (pin: ProsePin) => string
  pinPath: (absPath: string) => Promise<void>
  pickAndPin: () => Promise<void>
} {
  const proseStore = useProseStore()
  const workspaceStore = useWorkspaceStore()

  /** The ref for a path inside a workspace folder, or null outside them. */
  function refFor(absPath: string): ProseRef | null {
    const folder = workspaceStore.folderForPath(absPath)
    if (!folder) return null
    const rel = toPosix(absPath).slice(toPosix(folder.path).replace(/\/$/, '').length)
    try {
      return { rootId: folder.id, relPath: normalizeProseRelPath(rel.replace(/^\//, '')) }
    } catch {
      return null
    }
  }

  function absPathOf(ref: ProseRef): string | null {
    const folder = workspaceStore.folders.find((f) => f.id === ref.rootId)
    if (!folder) return null
    const root = toPosix(folder.path).replace(/\/$/, '')
    return ref.relPath ? `${root}/${ref.relPath}` : root
  }

  /** True when `absPath` is a pinned folder or lies inside one (spec D14). */
  function inPin(absPath: string): boolean {
    const path = toPosix(absPath)
    return proseStore.pins.some((pin) => {
      const root = absPathOf(pin)
      return !!root && (path === root || path.startsWith(`${root}/`))
    })
  }

  /** A pin's own label, else its folder's name. */
  function pinLabel(pin: ProsePin): string {
    if (pin.label) return pin.label
    if (pin.relPath) return pin.relPath.slice(pin.relPath.lastIndexOf('/') + 1)
    return workspaceStore.folders.find((f) => f.id === pin.rootId)?.name ?? 'Folder'
  }

  async function pinPath(absPath: string): Promise<void> {
    const ref = refFor(absPath)
    if (!ref) {
      notifyError({
        title: "Couldn't pin folder",
        description: `${absPath} is outside this workspace's folders. Add its folder to the workspace first, or pick a folder inside one.`
      })
      return
    }
    if (await proseStore.pin(ref)) useProsePanel().ensureVisible()
  }

  /** Pick a folder with the native dialog, starting in the PM root. */
  async function pickAndPin(): Promise<void> {
    const pmRoot = workspaceStore.folders.find((f) => f.id === workspaceStore.pmRootId)
    let picked: string | null
    try {
      picked = await window.api.openFolder({
        title: 'Pin Folder to Prose',
        defaultPath: pmRoot?.path
      })
    } catch (err) {
      notifyError({ title: "Couldn't open the folder picker", error: err })
      return
    }
    if (picked) await pinPath(picked)
  }

  return { refFor, absPathOf, inPin, pinLabel, pinPath, pickAndPin }
}
