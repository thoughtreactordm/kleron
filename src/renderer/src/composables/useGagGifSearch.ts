import { computed, ref } from 'vue'
import type { Ref } from 'vue'

import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatGagGif } from '@renderer/types'

const GIPHY_SEARCH_URL = 'https://api.giphy.com/v1/gifs/search'
const GIPHY_LIMIT = 18

interface GiphyImage {
  url?: string
  width?: string
  height?: string
}

interface GiphyGif {
  id: string
  title?: string
  alt_text?: string
  url?: string
  images?: {
    fixed_width_downsampled?: GiphyImage
    fixed_width?: GiphyImage
    original?: GiphyImage
  }
}

interface GiphySearchResponse {
  data?: GiphyGif[]
}

interface GagGifSearchState {
  loading: Ref<boolean>
  error: Ref<string | null>
  results: Ref<ChatGagGif[]>
  search: (query: string) => Promise<ChatGagGif[]>
  clear: () => void
}

export function useGagGifSearch(): GagGifSearchState {
  const settingsStore = useSettingsStore()
  const loading = ref(false)
  const error = ref<string | null>(null)
  const results = ref<ChatGagGif[]>([])

  const apiKey = computed(() => (settingsStore.get('chat.giphyApiKey') as string).trim())

  async function search(query: string): Promise<ChatGagGif[]> {
    const normalizedQuery = query.trim()
    if (!normalizedQuery) {
      results.value = []
      error.value = null
      return []
    }

    if (!apiKey.value) {
      results.value = []
      error.value = 'Add a GIPHY API key in Settings > Chat to use GIF search.'
      return []
    }

    loading.value = true
    error.value = null

    try {
      const url = new URL(GIPHY_SEARCH_URL)
      url.searchParams.set('api_key', apiKey.value)
      url.searchParams.set('q', normalizedQuery)
      url.searchParams.set('limit', String(GIPHY_LIMIT))
      url.searchParams.set('rating', 'g')
      url.searchParams.set('bundle', 'messaging_non_clips')

      const res = await fetch(url.toString())
      if (!res.ok) {
        throw new Error(`GIPHY search failed (${res.status})`)
      }

      const payload = (await res.json()) as GiphySearchResponse
      results.value = (payload.data ?? [])
        .map((item) => normalizeGiphyGif(item, normalizedQuery))
        .filter((item): item is ChatGagGif => item !== null)

      if (results.value.length === 0) {
        error.value = 'No GIFs matched that phrase.'
      }

      return results.value
    } catch (err) {
      results.value = []
      error.value = err instanceof Error ? err.message : 'GIF search failed.'
      return []
    } finally {
      loading.value = false
    }
  }

  function clear(): void {
    results.value = []
    error.value = null
  }

  return {
    loading,
    error,
    results,
    search,
    clear
  }
}

function normalizeGiphyGif(item: GiphyGif, query: string): ChatGagGif | null {
  const preview = item.images?.fixed_width_downsampled ?? item.images?.fixed_width
  const full = item.images?.original ?? item.images?.fixed_width
  const previewUrl = preview?.url ?? full?.url
  const gifUrl = full?.url ?? preview?.url

  if (!previewUrl || !gifUrl) return null

  return {
    id: item.id,
    provider: 'giphy',
    query,
    title: item.alt_text?.trim() || item.title?.trim() || query,
    sourceUrl: item.url,
    previewUrl,
    gifUrl,
    width: parseNumber(full?.width) ?? parseNumber(preview?.width),
    height: parseNumber(full?.height) ?? parseNumber(preview?.height)
  }
}

function parseNumber(value?: string): number | undefined {
  if (!value) return undefined
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? parsed : undefined
}
