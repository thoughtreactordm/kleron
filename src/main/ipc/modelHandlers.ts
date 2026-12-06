import type { WebContents } from 'electron'
import type { SpaceId } from '../../shared/spaces'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'
import type { ProjectModelService } from '../services/projectModel/ProjectModelService'
import { installProjectModelFsTap, projectModelFor } from '../services/projectModel/registry'
import { handleIpc } from './typedIpc'

/** The last `model.json` diagnostics logged per root, so a re-read doesn't repeat the line. */
const loggedDiagnostics = new Map<string, string>()

/**
 * Log `model.json` problems when they appear or change, and once when they
 * clear: a state, not an event (docs/DIAGNOSTICS.md § Repeats). The renderer
 * shows them; this keeps them in the tester's log.
 */
function noteModelDiagnostics(root: string, diagnostics: string[]): void {
  const key = diagnostics.join('\n')
  if (key === (loggedDiagnostics.get(root) ?? '')) return
  loggedDiagnostics.set(root, key)
  getDiagnosticsLog().record(
    key
      ? {
          src: 'main',
          level: 'warn',
          tag: 'model:invalid',
          msg: 'model.json has problems',
          data: { root, diagnostics }
        }
      : {
          src: 'main',
          level: 'info',
          tag: 'model:recovered',
          msg: 'model.json loads cleanly again',
          data: { root }
        }
  )
}

/** Each window's subscriptions, released when it goes away. */
const subscriptions = new Map<number, { service: ProjectModelService; typeId: string }[]>()

function trackSubscription(
  sender: WebContents,
  service: ProjectModelService,
  typeId: string
): void {
  let list = subscriptions.get(sender.id)
  if (!list) {
    list = []
    subscriptions.set(sender.id, list)
    const id = sender.id
    sender.once('destroyed', () => {
      for (const sub of subscriptions.get(id) ?? []) sub.service.unsubscribe(sub.typeId)
      subscriptions.delete(id)
    })
  }
  list.push({ service, typeId })
}

function untrackSubscription(
  sender: WebContents,
  service: ProjectModelService,
  typeId: string
): boolean {
  const list = subscriptions.get(sender.id)
  const index = list?.findIndex((s) => s.service === service && s.typeId === typeId) ?? -1
  if (index === -1) return false
  list!.splice(index, 1)
  return true
}

/** The project model channels (WS3-15, spec-widget-sdk-inspectors §4.1). */
export function registerModelHandlers(): void {
  installProjectModelFsTap()

  handleIpc('model:state', async (_event, spaceId?: SpaceId) => {
    const { service, root } = projectModelFor(spaceId)
    const state = await service.state()
    noteModelDiagnostics(root, state.diagnostics)
    return state
  })

  handleIpc('model:query', (_event, query, spaceId?: SpaceId) => {
    const model = projectModelFor(spaceId)
    return model.service.query(query, model.spaceId)
  })

  handleIpc('model:get', (_event, ref) => {
    const model = projectModelFor(ref.spaceId)
    return model.service.get({ ...ref, spaceId: model.spaceId })
  })

  handleIpc('model:write', (_event, req) => {
    const model = projectModelFor(req.ref.spaceId)
    return model.service.write({ ...req, ref: { ...req.ref, spaceId: model.spaceId } })
  })

  handleIpc('model:subscribe', async (event, typeId, spaceId?: SpaceId) => {
    const { service } = projectModelFor(spaceId)
    trackSubscription(event.sender, service, typeId)
    await service.subscribe(typeId)
  })

  handleIpc('model:unsubscribe', (event, typeId, spaceId?: SpaceId) => {
    const { service } = projectModelFor(spaceId)
    if (untrackSubscription(event.sender, service, typeId)) service.unsubscribe(typeId)
  })
}
