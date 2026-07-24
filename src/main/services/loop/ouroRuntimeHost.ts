// =============================================================================
// Production OuroRuntime singleton — wires LM-03/04/06/09 for IPC (LM-05 / LM-11).
// =============================================================================
// Lazy so unit tests can import OuroRuntime without constructing this host.
// Handlers call getOuroRuntime(); tests may inject via setOuroRuntime.
// =============================================================================

import { emitLoopRunEvent } from './emitLoopRunEvent'
import { createClaudeCloudExecutor } from './executors/ClaudeCloudExecutor'
import { createCodexCloudExecutor } from './executors/CodexCloudExecutor'
import { createDelegateExecutor } from './executors/DelegateExecutor'
import { createExecutorRegistry } from './executors/ExecutorRegistry'
import { createLocalAgentExecutor } from './executors/LocalAgentExecutor'
import { loopGraphService } from './LoopGraphService'
import { loopRunService } from './LoopRunService'
import { createOuroRuntime, type OuroRuntime } from './OuroRuntime'

let instance: OuroRuntime | null = null

/** Shared runtime bound to the open project's graph/run stores + local/cloud executors. */
export function getOuroRuntime(): OuroRuntime {
  if (!instance) {
    const executors = createExecutorRegistry([
      createLocalAgentExecutor(),
      createDelegateExecutor(),
      createClaudeCloudExecutor(),
      createCodexCloudExecutor()
    ])
    instance = createOuroRuntime({
      runs: loopRunService,
      graphs: {
        read: (id) => loopGraphService.read(id)
      },
      executors,
      emit: emitLoopRunEvent
    })
  }
  return instance
}

/** Test / hot-reload helper — pass `null` to drop the singleton. */
export function setOuroRuntime(runtime: OuroRuntime | null): void {
  instance = runtime
}
