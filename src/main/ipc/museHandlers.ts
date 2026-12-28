import { tmpdir } from 'os'
import { app } from 'electron'
import type { MuseCatalogHealth, MuseModelList } from '../../shared/museCatalog'
import { MuseStartError } from '../adapters/muse/museAcp'
import { cachedMuseCatalog, loadMuseCatalog, museInstalled } from '../adapters/muse/museCatalog'
import { handleIpc } from './typedIpc'

export interface MuseModelInfo {
  key: string
  displayName: string
}

/**
 * The chat models `muse acp` offers, from a short session (no prompt, so
 * nothing is billed) or the cache a live chat or delegate keeps. Degraded
 * health, never a throw: pickers render an empty Muse group, not an error.
 */
async function listMuseModels(force: boolean): Promise<MuseModelList> {
  const degraded = (
    reason: NonNullable<MuseCatalogHealth['reason']>,
    detail: string,
    retryable: boolean
  ): MuseModelList => ({
    models: [],
    health: { state: 'degraded', reason, detail, retryable }
  })
  if (!museInstalled()) {
    return degraded(
      'not-installed',
      'The `muse` CLI was not found. Install Muse (`irm https://dev.meta.ai/install.ps1 | iex` on Windows), then retry.',
      false
    )
  }
  try {
    const catalog =
      (!force && cachedMuseCatalog()) || (await loadMuseCatalog(tmpdir(), app.getVersion()))
    return {
      models: catalog.models.map((m) => ({ key: m.id, displayName: m.name })),
      health: catalog.models.length
        ? { state: 'ok' }
        : {
            state: 'degraded',
            reason: 'not-running',
            detail: 'muse listed no models.',
            retryable: true
          },
      modes: catalog.modes
    }
  } catch (err) {
    // surfaced: returned as a degraded health state with the message
    const message = err instanceof Error ? err.message : String(err)
    if (err instanceof MuseStartError) {
      if (err.kind === 'not-installed') return degraded('not-installed', message, false)
      if (err.kind === 'auth') return degraded('not-signed-in', message, true)
    }
    return degraded('not-running', message, true)
  }
}

export function registerMuseHandlers(): void {
  // Filesystem-only probe (`muse` resolvable, never spawned) so pickers can
  // reserve the Muse slot at boot while discovery itself stays lazy.
  handleIpc('muse:isInstalled', (): boolean => museInstalled())

  handleIpc('muse:listModels', async (_event, force?: unknown): Promise<MuseModelList> =>
    listMuseModels(force === true)
  )
}
