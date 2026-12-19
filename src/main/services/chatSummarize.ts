// One writing-model call that summarizes a chat for the host (distill to wiki,
// HTTP/Ollama checkpoints; spec-chat-compaction CC5, CC8). It owns the model
// ladder so every chat summary picks models the same way, and works offline.

import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { DETACHED_TASK_OWNER_PREFIX } from '../../shared/streamEvents'
import type { RouteHints } from '../../shared/delegate/route'
import { hostCompletion, type HostCompletion } from './delegate'

const WRITING_CHEAP: RouteHints = { taskClass: 'writing', maxTier: 'cheap' }
const WRITING_LOCAL: RouteHints = { taskClass: 'writing', maxTier: 'local' }
const TIMEOUT_SECONDS = 120

export interface ChatSummaryRequest {
  /** Names the detached owner (`detached:<job>`) and the scratch folder. */
  job: string
  prompt: string
  /**
   * The chat's own local Ollama model (`ollama:<model>`), when it runs on one:
   * the summary runs there first, so a local-only setup never needs the cloud.
   */
  localModel?: string
}

/**
 * Summarize on the chat's local model when it has one, otherwise the cheap
 * tier, then the local tier. Null when nothing answered: the caller falls back
 * to its plain digest.
 */
export async function summarizeChat(req: ChatSummaryRequest): Promise<HostCompletion | null> {
  const scratch = path.join(app.getPath('userData'), `${req.job}-scratch`)
  fs.mkdirSync(scratch, { recursive: true })
  const run = (hints: RouteHints, explicit?: string): Promise<HostCompletion | null> =>
    hostCompletion({
      owner: `${DETACHED_TASK_OWNER_PREFIX}${req.job}`,
      prompt: req.prompt,
      cwd: scratch,
      hints,
      ...(explicit && { explicit }),
      timeoutSeconds: TIMEOUT_SECONDS
    })
  if (req.localModel) {
    return (await run(WRITING_LOCAL, req.localModel)) ?? (await run(WRITING_LOCAL))
  }
  return (await run(WRITING_CHEAP)) ?? (await run(WRITING_LOCAL))
}
