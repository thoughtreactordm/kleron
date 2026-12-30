import { invokeIpc, onIpc } from '../ipc'
import type { SaveSpaceAsBlueprintInput } from '@shared/blueprints'

export const blueprintsApi = {
  blueprintList: () => invokeIpc('blueprint:list'),
  blueprintGet: (id: string) => invokeIpc('blueprint:get', id),
  blueprintSaveFromSpace: (input: SaveSpaceAsBlueprintInput) =>
    invokeIpc('blueprint:saveFromSpace', input),
  blueprintDelete: (id: string) => invokeIpc('blueprint:delete', id),
  onBlueprintsChanged: (callback: () => void): (() => void) => onIpc('blueprints:changed', callback)
}
