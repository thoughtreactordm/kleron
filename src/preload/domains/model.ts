import { invokeIpc, onIpc } from '../ipc'
import type {
  ModelChangedEvent,
  ModelQuery,
  ModelWriteRequest,
  RecordRef
} from '@shared/projectModel'
import type { SpaceId } from '@shared/spaces'

/** The project model (WS3-15): types, records and changes from `.kleron/model.json`. */
export const modelApi = {
  modelState: (spaceId?: SpaceId) => invokeIpc('model:state', spaceId),
  modelQuery: (query: ModelQuery, spaceId?: SpaceId) => invokeIpc('model:query', query, spaceId),
  modelGet: (ref: RecordRef) => invokeIpc('model:get', ref),
  modelWrite: (req: ModelWriteRequest) => invokeIpc('model:write', req),
  modelSubscribe: (typeId: string, spaceId?: SpaceId) =>
    invokeIpc('model:subscribe', typeId, spaceId),
  modelUnsubscribe: (typeId: string, spaceId?: SpaceId) =>
    invokeIpc('model:unsubscribe', typeId, spaceId),
  onModelChanged: (callback: (event: ModelChangedEvent) => void): (() => void) =>
    onIpc('model:changed', callback)
}
