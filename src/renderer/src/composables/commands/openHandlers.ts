// Main-process `kleron:open-*` broadcasts (fired by the Kleron MCP tools when
// a live agent asks to surface something) bridged into the renderer's own open
// flows. Registered once at boot by `registerAppCommands`; the listeners live
// for the app's lifetime (App.vue is the root), so no teardown is wired.

import { useAppStore } from '../../stores/app'
import { notifyClaimRefused } from '../../utils/notifyClaimRefused'
import { invalidateArtifactExistence, useArtifactPanel } from '../useArtifactPanel'
import { useWikiPanel } from '../useWikiPanel'
import { useWikiIndex } from '../useWikiIndex'

// ---------------------------------------------------------------------------
// kleron:open-doc / kleron:open-card → WikiPanel navigation (B3)
// ---------------------------------------------------------------------------
// Bridges the main-process MCP broadcasts
// (`kleron:open-doc` { path } / `kleron:open-card` { taskId }, fired by
// KleronMcpService when a live agent asks to surface a doc/card) into the
// renderer WikiPanel:
//   - open-doc:  `kleron_open_doc` documents its `path` as a vault-relative
//                doc name ("about-page-direction"), so resolve that against the
//                space's wiki. An absolute path still opens directly.
//   - open-card: resolve the taskId → its board `.md` path, then open it.
//
// The preload bridge methods `onKleronOpenDoc` / `onKleronOpenCard` mirror the
// `onWikiChanged` / `onKanbanChanged` pattern.
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// kleron:open-artifact → ArtifactPanel navigation (WS14-3)
// ---------------------------------------------------------------------------
// Fired by the `kleron_create_artifact` tool / `create_artifact` marker verb:
// every publish opens the artifact's panel, and a re-publish of a known id
// refreshes and refocuses the panel already showing it.
// ---------------------------------------------------------------------------

export function useArtifactOpenHandlers(): void {
  const { openArtifact } = useArtifactPanel()

  window.api.onKleronOpenArtifact((payload) => {
    if (!payload?.id) return
    // A publish can resurrect an id an inline card had already found missing.
    invalidateArtifactExistence(payload.id)
    void openArtifact(payload)
  })
}

// ---------------------------------------------------------------------------
// kleron:open-project → app store openProject (WS4-3)
// ---------------------------------------------------------------------------
// Fired by the kleron_open_project / kleron_create_project tools with
// { path, name }. Goes through the canonical project-open flow so the
// agent-driven open behaves exactly like a user picking the folder: space:open,
// recent-projects bookkeeping, and the space lifecycle hooks all run through
// useAppStore.openProject.
// ---------------------------------------------------------------------------

export function useProjectOpenHandler(): void {
  const appStore = useAppStore()

  window.api.onKleronOpenProject(({ path, name }) => {
    if (!path) return
    void appStore.openProject({ path, name: name || path }).then((opened) => {
      if (!opened.ok) notifyClaimRefused(name || path, opened.holder)
    })
  })
}
