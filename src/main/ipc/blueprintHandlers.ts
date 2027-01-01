import path from 'path'
import { app } from 'electron'
import { serializeError } from '../../shared/diagnostics'
import type { SaveSpaceAsBlueprintInput } from '../../shared/blueprints'
import { BlueprintService } from '../services/BlueprintService'
import { getCurrentProjectPath } from '../services/projectState'
import { broadcast } from '../services/windowBroadcast'
import { recordDiagnostic } from '../diagnostics/record'
import { handleIpc } from './typedIpc'

let serviceInstance: BlueprintService | null = null

export function getBlueprintService(): BlueprintService {
  if (!serviceInstance) {
    serviceInstance = new BlueprintService(path.join(app.getPath('home'), '.kleron', 'blueprints'))
  }
  return serviceInstance
}

export function registerBlueprintHandlers(): void {
  const service = getBlueprintService()

  handleIpc('blueprint:list', () => service.listBlueprints())

  handleIpc('blueprint:get', (_event, id: string) => service.getBlueprint(id))

  handleIpc('blueprint:saveFromSpace', async (_event, input: SaveSpaceAsBlueprintInput) => {
    const spacePath = input.spacePath?.trim() || getCurrentProjectPath()
    if (!spacePath) {
      return { ok: false as const, error: 'No active space to save as a blueprint.' }
    }
    try {
      const blueprint = await service.saveSpaceAsBlueprint(input, spacePath)
      broadcast('blueprints:changed')
      return { ok: true as const, blueprint }
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'blueprints',
        msg: 'failed to save space as blueprint',
        data: { name: input.name, error: serializeError(err) }
      })
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Could not save space as blueprint.'
      }
    }
  })

  handleIpc('blueprint:delete', async (_event, id: string) => {
    const result = await service.deleteCustomBlueprint(id)
    if (result.ok) broadcast('blueprints:changed')
    return result
  })
}
