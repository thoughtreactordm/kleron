// =============================================================================
// loopRunHost — production LoopRunService singleton (LM-04).
// =============================================================================
// Kept separate from LoopRunService.ts so that module stays electron-free for
// vitest. Static imports here are required: a runtime `require('../ChatDatabase')`
// breaks after electron-vite bundles main into `out/main/index.js` (the relative
// path no longer resolves).
// =============================================================================

import { getChatDatabase } from '../ChatDatabase'
import { getCurrentProjectPath } from '../projectState'
import { LoopRunService } from './LoopRunService'
import { SqliteLoopRunStore } from './LoopRunStore'

export function createLoopRunService(
  resolveRoot: () => string | null = getCurrentProjectPath
): LoopRunService {
  return new LoopRunService(
    resolveRoot,
    (projectPath) => new SqliteLoopRunStore(getChatDatabase(projectPath))
  )
}

/** Shared singleton bound to the currently-open project. */
export const loopRunService = createLoopRunService()
