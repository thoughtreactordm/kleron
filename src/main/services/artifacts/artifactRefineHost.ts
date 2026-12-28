// Production ArtifactRefineService singleton. Electron-bound deps are static-imported and injected
// here, since the service must stay electron-free for vitest. A lazy
// require('./ArtifactStoreService') cannot resolve in out/main/index.js, the electron-vite bundle.

import { getExecutorRegistry } from '../executors/registryHost'
import { getCurrentProjectPath } from '../projectState'
import { broadcast } from '../windowBroadcast'
import { ArtifactRefineService } from './ArtifactRefineService'
import { ArtifactStoreService } from './ArtifactStoreService'

/** Shared singleton. Each run stays bound to the project it started in. */
export const artifactRefineService = new ArtifactRefineService({
  storeFor: (root) => new ArtifactStoreService(() => root),
  resolveExecutor: (id) => getExecutorRegistry().tryResolve(id),
  broadcast,
  resolveRoot: getCurrentProjectPath
})
