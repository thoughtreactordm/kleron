// ---------------------------------------------------------------------------
// kleron:open-doc / kleron:open-card → WikiPanel navigation (B3)
// ---------------------------------------------------------------------------
// Called once from App.vue setup. Bridges the main-process MCP broadcasts
// (`kleron:open-doc` { path } / `kleron:open-card` { taskId }, fired by
// KleronMcpService when a live agent asks to surface a doc/card) into the
// renderer WikiPanel:
//   - open-doc:  `kleron_open_doc` documents its `path` as a vault-relative
//                doc name ("about-page-direction"), so resolve that against the
//                space's wiki. An absolute path still opens directly.
//   - open-card: resolve the taskId → its board `.md` path, then open it.
//
// The preload bridge methods `onKleronOpenDoc` / `onKleronOpenCard` mirror the
// `onWikiChanged` / `onKanbanChanged` pattern. Listeners live for the app's
// lifetime (App.vue is the root), so no teardown is wired.
// ---------------------------------------------------------------------------

import { useWikiPanel } from './useWikiPanel'
import { useWikiIndex } from './useWikiIndex'

export function useWikiOpenHandlers(): void {
  const { openWiki, openDoc } = useWikiPanel()
  const wikiIndex = useWikiIndex()

  window.api.onKleronOpenDoc(({ path }) => {
    if (!path) return
    if (isAbsolutePath(path)) openWiki(path)
    else openDoc(path.replace(/\.md$/i, ''))
  })

  window.api.onKleronOpenCard(({ taskId }) => {
    void resolveCardPath(taskId).then((path) => {
      if (path) openWiki(path)
    })
  })

  /**
   * Resolve a kanban card's ULID to its absolute `.md` path. The main process
   * `kanbanGetCardPath` is authoritative (it knows the on-disk filename);
   * fall back to the renderer index mirror if it returns nothing.
   */
  async function resolveCardPath(taskId: string): Promise<string | null> {
    try {
      const fromMain = await window.api.kanbanGetCardPath(taskId)
      if (fromMain) return fromMain
    } catch {
      // fall through to the index mirror
    }
    const entry = wikiIndex.entryFor(taskId)
    return entry ? wikiIndex.pathForEntry(entry) : null
  }
}

/** POSIX root, Windows drive (`C:\` or `C:/`) or UNC share. */
function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\')
}
