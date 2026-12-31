import { tmpdir } from 'os'
import { app } from 'electron'
import type { MuseCatalogHealth, MuseModelList } from '../../shared/museCatalog'
import type { MuseTrustReply } from '../../shared/museTrust'
import { MuseStartError } from '../adapters/muse/museAcp'
import { cachedMuseCatalog, loadMuseCatalog, museInstalled } from '../adapters/muse/museCatalog'
import {
  museFolderToTrust,
  trustMuseFolder,
  untrustMuseFolder
} from '../adapters/muse/museFolderTrust'
import type { MuseFolderTrustDeps } from '../adapters/muse/museFolderTrust'
import { museTrustFilePath, museTrustTarget, readTrustDecisions } from '../adapters/muse/museTrust'
import { museAcpSession, museFolderFor } from '../adapters/muse/session'
import { getConversation } from '../services/ChatDatabase'
import { chatDbRouter } from '../services/chatDbRouting'
import { settingsService } from '../services/SettingsService'
import { handleIpc } from './typedIpc'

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

/** Where the chat runs, from its session or its saved record. The renderer never names a path. */
function chatFolder(conversationId: string): string | null {
  const live = museAcpSession.cwdOf(conversationId)
  if (live) return live
  const projectKey = chatDbRouter.projectFor(conversationId)
  const chat = projectKey ? getConversation(projectKey, conversationId) : null
  return chat ? museFolderFor(chat.placement?.cwd ?? chat.cwd ?? undefined) : null
}

const trustDeps: MuseFolderTrustDeps = {
  folderOf: chatFolder,
  projectOf: (cwd) => museTrustTarget(cwd),
  decisions: () => readTrustDecisions(museTrustFilePath()),
  trusted: () => settingsService.get('muse.trustedFolders'),
  save: (folders) => settingsService.set('muse.trustedFolders', folders),
  isBusy: (conversationId) => museAcpSession.isBusy(conversationId),
  restartIdle: (matches) => museAcpSession.restartIdle(matches)
}

async function trustReply(
  change: () => MuseTrustReply | Promise<MuseTrustReply>
): Promise<MuseTrustReply> {
  try {
    return await change()
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export function registerMuseHandlers(): void {
  handleIpc('muse:listModels', async (_event, force?: unknown): Promise<MuseModelList> =>
    listMuseModels(force === true)
  )
  handleIpc('muse:folderToTrust', (_event, { conversationId }) =>
    trustReply(() => museFolderToTrust(conversationId, trustDeps))
  )
  handleIpc('muse:trustFolder', (_event, input) =>
    trustReply(() => trustMuseFolder(input, trustDeps))
  )
  handleIpc('muse:untrustFolder', (_event, { folder }) =>
    trustReply(() => untrustMuseFolder(folder, trustDeps))
  )
}
