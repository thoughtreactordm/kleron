import { onIpc } from '../ipc'
import type { ModelChangedEvent } from '@shared/projectModel'

/** Board and wiki changes as model changes, relayed to the widgets that read them. */
export const modelApi = {
  onModelChanged: (callback: (event: ModelChangedEvent) => void): (() => void) =>
    onIpc('model:changed', callback)
}
