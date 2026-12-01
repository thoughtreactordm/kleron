import { invokeIpc, onIpc } from '../ipc'
import type {
  ArtifactBlockedRequest,
  ArtifactRefineRequest,
  ArtifactRefineRun,
  ArtifactVersionRef
} from '@shared/artifacts'

export const artifactsApi = {
  // Artifact store (WS14 — .kleron/artifacts versioned agent output). Reads
  // only; artifacts are ingested by agent tools in main, not by the renderer.
  artifactsList: () => invokeIpc('artifacts:list'),
  artifactsGet: (id: string) => invokeIpc('artifacts:get', id),
  artifactsReadVersion: (id: string, version?: ArtifactVersionRef) =>
    invokeIpc('artifacts:readVersion', id, version),
  artifactsVersionPath: (id: string, version?: ArtifactVersionRef) =>
    invokeIpc('artifacts:versionPath', id, version),

  // Artifact view (WS14-5 — `html` on a partition-isolated WebContentsView).
  // Returns the static PreviewSession whose bounds ArtifactPanel reports.
  artifactsOpenView: (id: string, version?: ArtifactVersionRef) =>
    invokeIpc('artifacts:openView', id, version),
  artifactsCloseView: (id: string) => invokeIpc('artifacts:closeView', id),
  artifactsOpenExternal: (id: string, version?: ArtifactVersionRef) =>
    invokeIpc('artifacts:openExternal', id, version),
  artifactsSaveAs: (id: string, version?: ArtifactVersionRef) =>
    invokeIpc('artifacts:saveAs', id, version),
  artifactsSaveScreenshot: (id: string, dataUri: string) =>
    invokeIpc('artifacts:saveScreenshot', id, dataUri),
  // Refine with… (WS14-11 — hand the artifact to any configured model). Start
  // rejects when the run never got off the ground; everything after that
  // arrives on `artifacts:refine-state`.
  artifactsRefine: (request: ArtifactRefineRequest) => invokeIpc('artifacts:refine', request),
  artifactsRefineCancel: (runId: string) => invokeIpc('artifacts:refineCancel', runId),
  artifactsRefineActive: (artifactId: string) => invokeIpc('artifacts:refineActive', artifactId),
  onArtifactRefineState: (callback: (run: ArtifactRefineRun) => void): (() => void) =>
    onIpc('artifacts:refine-state', callback),
  /** Requests the egress policy cancelled, so the panel can explain a broken artifact. */
  onArtifactBlockedRequest: (callback: (blocked: ArtifactBlockedRequest) => void): (() => void) =>
    onIpc('artifacts:blocked-request', callback)
}
