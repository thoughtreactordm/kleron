// Production ArtifactRefineService singleton. Electron-bound deps are static-imported and injected
// here, since the service must stay electron-free for vitest. A lazy
// require('./ArtifactStoreService') cannot resolve in out/main/index.js, the electron-vite bundle.

import { getExecutorRegistry } from '../executors/registryHost'
import { getCurrentProjectPath } from '../projectState'
import { broadcast } from '../windowBroadcast'
import { ArtifactRefineService } from './ArtifactRefineService'
import { artifactStoreService } from './ArtifactStoreService'

/** Shared singleton bound to the currently-open project. */
export const artifactRefineService = new ArtifactRefineService({
  store: artifactStoreService,
  resolveExecutor: (id) => getExecutorRegistry().tryResolve(id),
  broadcast,
  resolveRoot: getCurrentProjectPath
})
