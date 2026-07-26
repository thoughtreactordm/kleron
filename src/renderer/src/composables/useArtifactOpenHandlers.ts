// ---------------------------------------------------------------------------
// kleron:open-artifact → ArtifactPanel navigation (WS14-3)
// ---------------------------------------------------------------------------
// Called once from App.vue setup. Bridges the main-process broadcast fired by
// the `kleron_create_artifact` tool / `create_artifact` marker verb into the
// renderer: every publish opens the artifact's panel, and a re-publish of a
// known id refreshes and refocuses the panel already showing it.
//
// Mirrors `useWikiOpenHandlers`. The listener lives for the app's lifetime
// (App.vue is the root), so no teardown is wired.
// ---------------------------------------------------------------------------

import { invalidateArtifactExistence, useArtifactPanel } from './useArtifactPanel'

export function useArtifactOpenHandlers(): void {
  const { openArtifact } = useArtifactPanel()

  window.api.onKleronOpenArtifact((payload) => {
    if (!payload?.id) return
    // A publish can resurrect an id an inline card had already found missing.
    invalidateArtifactExistence(payload.id)
    void openArtifact(payload)
  })
}
