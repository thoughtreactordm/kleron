import { ipcMain } from 'electron'
import { getSecretsService } from '../services/secretsHost'

const GIPHY_SEARCH_URL = 'https://api.giphy.com/v1/gifs/search'
const GIPHY_LIMIT = 18

type GiphySearchResult = { ok: true; data: unknown[] } | { ok: false; reason: 'no-key' }

/**
 * GIPHY search runs here because its API key is a secret the renderer never
 * sees in plaintext. Returns the raw `data` array; the renderer normalizes it.
 */
export function registerGiphyHandlers(): void {
  ipcMain.handle('giphy:search', async (_event, query: string): Promise<GiphySearchResult> => {
    const apiKey = getSecretsService().get('chat.giphyApiKey').trim()
    if (!apiKey) return { ok: false, reason: 'no-key' }

    const url = new URL(GIPHY_SEARCH_URL)
    url.searchParams.set('api_key', apiKey)
    url.searchParams.set('q', String(query))
    url.searchParams.set('limit', String(GIPHY_LIMIT))
    url.searchParams.set('rating', 'g')
    url.searchParams.set('bundle', 'messaging_non_clips')

    const res = await fetch(url.toString())
    if (!res.ok) throw new Error(`GIPHY search failed (${res.status})`)
    const payload = (await res.json()) as { data?: unknown[] }
    return { ok: true, data: payload.data ?? [] }
  })
}
