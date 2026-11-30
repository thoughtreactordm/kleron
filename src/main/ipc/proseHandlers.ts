import { ipcMain } from 'electron'
import {
  PROSE_AI_OWNER,
  PROSE_CONTEXT_DOC_LIMIT,
  type ProseAiResult,
  type ProseAiStart,
  type ProseImageSource,
  type ProseRef
} from '../../shared/prose'
import type { StreamEvent } from '../../shared/streamEvents'
import { proseConfigService } from '../services/ProseConfigService'
import { delegateJobService, resolveDelegateModel } from '../services/delegate'
import { broadcast } from '../services/windowBroadcast'
import { getPmRoot } from '../services/projectState'

/** A Prose AI job's wall clock: a long section can take a slow local model a while. */
const PROSE_AI_TIMEOUT_SECONDS = 180

/**
 * Start an inline AI action (WS27-14) on the delegate job service, smart-routed
 * as writing work. The editor applies the returned text itself, so the job stays
 * read-only — it does not pass `needs: ['write']`. The jobs belong to no chat,
 * so they are filed under `PROSE_AI_OWNER` and their task events go out under
 * it for the Agents panel.
 */
async function startProseAi(prompt: string): Promise<ProseAiStart> {
  // The space the editor is in, frozen now: the job may run after a switch.
  const root = getPmRoot() ?? undefined
  const roots = root ? { cwd: root, projectRoot: root } : {}
  let resolved: Awaited<ReturnType<typeof resolveDelegateModel>>
  try {
    resolved = await resolveDelegateModel({ prompt, hints: { taskClass: 'writing' }, ...roots })
  } catch (err) {
    // surfaced: returned to the editor as the start's error message
    return { error: err instanceof Error ? err.message : String(err) }
  }
  if (!resolved) {
    return {
      error:
        'No writing model is set up. Pick a default delegate or fill the smart-routing ladder.',
      unconfigured: true
    }
  }
  const jobId = delegateJobService.start({
    conversationId: PROSE_AI_OWNER,
    emit: (partial) => {
      const event: StreamEvent = { ...partial, agentId: PROSE_AI_OWNER, timestamp: Date.now() }
      broadcast('parser:event', [event])
    },
    model: resolved.id,
    prompt,
    timeoutSeconds: PROSE_AI_TIMEOUT_SECONDS,
    source: resolved.source,
    ...roots,
    ...(resolved.route && { route: resolved.route }),
    ...(resolved.escalation && { escalation: resolved.escalation })
  })
  return { jobId, model: resolved.id }
}

async function awaitProseAi(jobId: string): Promise<ProseAiResult> {
  // Past the job's own wall clock, so the job settles first, with an escalation's time to spare.
  const result = await delegateJobService.await(
    PROSE_AI_OWNER,
    jobId,
    PROSE_AI_TIMEOUT_SECONDS * 2 + 30
  )
  if (!result) return { success: false, text: '', model: '', error: 'The job is gone.' }
  return {
    success: result.success,
    text: result.text,
    model: result.model,
    ...(result.error && { error: result.error })
  }
}

/** Register the Prose navigator channels backed by `.kleron/prose.json` (WS27-2). */
export function registerProseHandlers(): void {
  ipcMain.handle('prose:get-config', () => proseConfigService.getState())

  ipcMain.handle('prose:pin', (_event, ref: ProseRef, label?: string) =>
    proseConfigService.pin(ref, label)
  )

  ipcMain.handle('prose:unpin', (_event, pinId: string) => proseConfigService.unpin(pinId))

  ipcMain.handle('prose:set-pin-label', (_event, pinId: string, label: string | null) =>
    proseConfigService.setPinLabel(pinId, label)
  )

  ipcMain.handle('prose:set-favorite', (_event, ref: ProseRef, favorite: boolean) =>
    proseConfigService.setFavorite(ref, favorite)
  )

  ipcMain.handle('prose:set-order', (_event, folder: ProseRef, names: string[]) =>
    proseConfigService.setOrder(folder, names)
  )

  // Navigator file operations (WS27-6)
  ipcMain.handle('prose:create-doc', (_event, folder: ProseRef, input: string) =>
    proseConfigService.createDoc(folder, input)
  )

  ipcMain.handle('prose:create-folder', (_event, folder: ProseRef, name: string) =>
    proseConfigService.createFolder(folder, name)
  )

  ipcMain.handle(
    'prose:move',
    (_event, from: ProseRef, toFolder: ProseRef, name: string, order?: string[]) =>
      proseConfigService.move(from, toFolder, name, order)
  )

  ipcMain.handle('prose:trash', (_event, ref: ProseRef) => proseConfigService.trash(ref))

  ipcMain.handle('prose:touch-recent', (_event, ref: ProseRef) =>
    proseConfigService.touchRecent(ref)
  )

  // Search across pins (WS27-7); each window's newest query cancels its older ones.
  ipcMain.handle('prose:search', (event, query: string) =>
    proseConfigService.search(query, event.sender.id)
  )

  // Doc or folder as chat context (WS27-9)
  ipcMain.handle('prose:list-docs', (_event, folder: ProseRef) =>
    proseConfigService.listDocs(folder, PROSE_CONTEXT_DOC_LIMIT)
  )

  // Paste or drop images into a doc (WS27-13)
  ipcMain.handle('prose:save-image', (_event, doc: ProseRef, source: ProseImageSource) =>
    proseConfigService.saveImage(doc, source)
  )

  // Promote to Wiki (WS27-15)
  ipcMain.handle('prose:promote-plan', (_event, ref: ProseRef) =>
    proseConfigService.promotePlan(ref)
  )

  ipcMain.handle('prose:promote', (_event, ref: ProseRef, name: string) =>
    proseConfigService.promote(ref, name)
  )

  // Inline AI actions (WS27-14)
  ipcMain.handle('prose:ai-start', (_event, prompt: string) => startProseAi(prompt))

  ipcMain.handle('prose:ai-await', (_event, jobId: string) => awaitProseAi(jobId))

  ipcMain.handle('prose:ai-cancel', (_event, jobId: string) =>
    delegateJobService.cancel(PROSE_AI_OWNER, jobId)
  )
}
