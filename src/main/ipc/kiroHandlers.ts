import { kiroCatalog } from '../adapters/kiro/catalogStore'
import { detectCapabilities } from '../services/CapabilityService'
import { EMPTY_KIRO_CATALOG, type KiroCatalogResult } from '../../shared/kiroCatalog'
import { handleIpc } from './typedIpc'

export function registerKiroHandlers(): void {
  // Lazy: the renderer asks when a picker opens or a Kiro selection is
  // restored, and forces a re-discovery from the palette or a capability
  // refresh. Never on app start.
  handleIpc('kiro:listModels', async (_e, force?: boolean): Promise<KiroCatalogResult> => {
    // The cached capability probe first, so a missing or outdated CLI never spawns.
    const cap = (await detectCapabilities(false))['cli.kiro']
    if (cap && !cap.available) {
      return {
        catalog: EMPTY_KIRO_CATALOG,
        health: {
          state: 'degraded',
          reason: cap.version ? 'too-old' : 'not-installed',
          detail: cap.hint ?? 'Kiro CLI was not found on your PATH.',
          retryable: false
        }
      }
    }
    return kiroCatalog.list(force === true)
  })
}
