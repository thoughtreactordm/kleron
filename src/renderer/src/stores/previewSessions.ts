// =============================================================================
// Phase X — Builder Mode — Preview sessions store (renderer side)
// =============================================================================
// Thin Pinia store mirroring PreviewSessionManager state into the renderer.
// At this card boundary it only tracks the per-project ProjectSupport result
// and the (still empty) list of active sessions — once the mount/CDP card
// lands it will subscribe to `builder:preview:event` and populate `sessions`.
//
// **Not** `useBuilderStore` (that's WS-C / SelectedElement). This store is
// session bookkeeping only.
//
// Reference: WS-A — Preview Session Layer §Deliverables (previewSessions.ts).
// =============================================================================

import { defineStore } from 'pinia'
import type { PreviewSession, ProjectSupport } from '@shared/builder/preview'

interface State {
  /** Active preview sessions, keyed by sessionId. Populated by the mount card. */
  sessions: PreviewSession[]
  /** Cached ProjectSupport for the currently-open project root. */
  currentProjectSupport: ProjectSupport | null
  /** True while a detectSupport IPC call is in flight. */
  isDetecting: boolean
}

export const usePreviewSessionsStore = defineStore('previewSessions', {
  state: (): State => ({
    sessions: [],
    currentProjectSupport: null,
    isDetecting: false
  }),
  getters: {
    hasAnySession(state): boolean {
      return state.sessions.length > 0
    }
  },
  actions: {
    /**
     * Run support detection for a project root and cache the result. Idempotent
     * — subsequent calls overwrite the cache. Safe to call when projectRoot is
     * empty (clears the cache).
     */
    async detectSupport(projectRoot: string | null | undefined): Promise<void> {
      if (!projectRoot) {
        this.currentProjectSupport = null
        return
      }
      this.isDetecting = true
      try {
        this.currentProjectSupport = await window.api.builderPreviewDetectSupport(projectRoot)
      } catch (err) {
        // Detection should never throw — but if it does, surface a preview-only
        // descriptor with the error reason rather than silently failing.
        this.currentProjectSupport = {
          mode: 'preview-only',
          framework: 'unknown',
          bundler: 'unknown',
          reason: `Support detection failed: ${(err as Error).message}`,
          devCommand: null,
          capabilities: {
            picker: false,
            liveEdit: false,
            insights: true,
            playwrightSuite: true,
            playwrightLiveAssertion: true,
            detachedDevtools: true
          },
          tailwindPresent: false
        }
      } finally {
        this.isDetecting = false
      }
    },
    clear(): void {
      this.sessions = []
      this.currentProjectSupport = null
    }
  }
})
