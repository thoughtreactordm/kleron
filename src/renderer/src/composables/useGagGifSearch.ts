import { ref } from 'vue'
import type { Ref } from 'vue'

import type { ChatGagGif } from '@renderer/types'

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

interface GagGifSearchState {
  loading: Ref<boolean>
  error: Ref<string | null>
  results: Ref<ChatGagGif[]>
  search: (query: string) => Promise<ChatGagGif[]>
  clear: () => void
}

export function useGagGifSearch(): GagGifSearchState {
  const loading = ref(false)
  const error = ref<string | null>(null)
  const results = ref<ChatGagGif[]>([])

  async function search(query: string): Promise<ChatGagGif[]> {
    const normalizedQuery = query.trim()
    if (!normalizedQuery) {
      results.value = []
      error.value = null
      return []
    }

    loading.value = true
    error.value = null

    try {
      const res = await window.api.giphySearch(normalizedQuery)
      if (!res.ok) {
        results.value = []
        error.value = 'Add a GIPHY API key in Settings > Providers & Keys to use GIF search.'
        return []
      }

      results.value = (res.data as GiphyGif[])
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
