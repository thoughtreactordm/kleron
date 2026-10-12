// =============================================================================
// Production ArtifactRefineService singleton (WS14-11).
// =============================================================================
// Static-import the Electron-bound deps here and inject them, the same shape
// `executors/registryHost` uses for the executors. The service itself must stay
// electron-free for vitest, and a lazy require() fallback cannot cover that:
// electron-vite bundles main into `out/main/index.js`, where a relative
// require('./ArtifactStoreService') has nothing to resolve against.
// =============================================================================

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
