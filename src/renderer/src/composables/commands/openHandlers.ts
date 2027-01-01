// Bridges main-process `kleron:open-*` broadcasts, fired by the Kleron MCP tools when a live agent
// asks to surface something, into the renderer's open flows. Registered once at boot by
// `registerAppCommands`; the listeners live for the app's lifetime, so no teardown is wired.

import { normalizeBlueprintLayoutPreset } from '@shared/blueprints'
import { useAppStore } from '../../stores/app'
import { useChatStore } from '../../stores/chat'
import { useLayoutStore } from '../../stores/layout'
import { writeProjectPreset } from '../../stores/layoutStorage'
import { notifyClaimRefused } from '../../utils/notifyClaimRefused'
import { notifyError } from '../../utils/notifyError'
import { shownSpaceId } from '../spaceScope'
import { useSpacesStrip } from '../useSpacesStrip'
import { invalidateArtifactExistence, useArtifactPanel } from '../useArtifactPanel'
import { useWikiPanel } from '../useWikiPanel'
import { useWikiIndex } from '../useWikiIndex'

// `kleron:open-doc` { path } takes a vault-relative doc name, resolved against the space's wiki;
// an absolute path opens directly. `kleron:open-card` { taskId } resolves to the card's board
// `.md` path, then opens it.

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

// Fired by the `kleron_create_artifact` tool / `create_artifact` marker verb: every publish opens
// the artifact's panel, and a re-publish of a known id refreshes and refocuses the panel already
// showing it.

export function useArtifactOpenHandlers(): void {
  const { openArtifact } = useArtifactPanel()

  window.api.onKleronOpenArtifact((payload) => {
    if (!payload?.id) return
    // A publish can resurrect an id an inline card had already found missing.
    invalidateArtifactExistence(payload.id)
    void openArtifact(payload)
  })
}

// Fired by `kleron_open_project` / `kleron_create_project` / Hub New Project. Applies any
// Blueprint preset, reliably switches out of the Hub even when another space is mounted behind
// it, rebinds any migrated Hub chat, and sends `project:open-confirmed` when correlated.

export function useProjectOpenHandler(): void {
  const appStore = useAppStore()
  const spacesStrip = useSpacesStrip()
  const layoutStore = useLayoutStore()
  const chatStore = useChatStore()

  window.api.onKleronOpenProject((payload) => {
    const { path, name, requestId, recommendedPreset, moveChatId } = payload
    const confirm = (ok: boolean, spaceId?: string, error?: string): void => {
      if (!requestId) return
      window.api.projectOpenConfirmed({ requestId, ok, spaceId, error })
    }

    if (!path) {
      confirm(false, undefined, 'Missing project path.')
      return
    }

    void (async () => {
      try {
        const preset = recommendedPreset ? normalizeBlueprintLayoutPreset(recommendedPreset) : null
        if (preset) {
          writeProjectPreset('chat', preset, path)
          writeProjectPreset('editor', preset, path)
        }

        const opened = await appStore.openProject({ path, name: name || path })
        if (!opened.ok) {
          notifyClaimRefused(name || path, opened.holder)
          confirm(false, undefined, 'Project is currently open in another Kleron window.')
          return
        }

        const targetSpaceId = shownSpaceId.value
        if (!targetSpaceId) {
          const error = `Could not mount space for "${name || path}".`
          notifyError({ title: `Couldn't open ${name || path}`, description: error })
          confirm(false, undefined, error)
          return
        }

        // Explicitly leave the Hub and wait for the space's grid to settle so a newly created
        // project reliably appears even if another space was already mounted behind the Hub.
        const entered = await spacesStrip.enterSpace(targetSpaceId)
        if (!entered || spacesStrip.atHub.value || shownSpaceId.value !== targetSpaceId) {
          spacesStrip.syncToProject(true)
          if (layoutStore.hasGrid(targetSpaceId) && !layoutStore.isGridActive(targetSpaceId)) {
            await layoutStore.whenGridRestored(targetSpaceId)
          }
        }

        if (preset && layoutStore.activePreset !== preset) {
          await layoutStore.applyPreset(preset)
        }

        if (moveChatId) {
          await chatStore.adoptMovedHubConversation(moveChatId, targetSpaceId, path)
          await layoutStore.openConversationPanel(moveChatId)
        }

        const switched = !spacesStrip.atHub.value && shownSpaceId.value === targetSpaceId
        if (!switched) {
          const error = `Space "${name || path}" did not switch into view.`
          notifyError({ title: `Couldn't open ${name || path}`, description: error })
          confirm(false, targetSpaceId, error)
          return
        }

        confirm(true, targetSpaceId)
      } catch (err) {
        notifyError({ title: `Couldn't open ${name || path}`, error: err })
        confirm(false, undefined, err instanceof Error ? err.message : String(err))
      }
    })()
  })
}
