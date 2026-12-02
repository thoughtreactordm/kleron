// useMcpLibrary — the external MCP servers Claude Code and Codex have configured (WS45-7).
//
// Module-level state, so the Bridge tab's list and settings search (which learns the server
// names to find and deep-link them) read the same load. Reading spawns `codex mcp list`, so
// search only loads once per window and the tab re-reads when it mounts or on Refresh.

import { ref } from 'vue'
import type { McpLibraryEntry } from '@shared/mcpRegistry'

const entries = ref<McpLibraryEntry[]>([])
const warnings = ref<string[]>([])
const loading = ref(false)
const loaded = ref(false)
const error = ref('')
let inflight: Promise<void> | null = null

function load(): Promise<void> {
  inflight ??= (async () => {
    loading.value = true
    error.value = ''
    try {
      const response = await window.api.mcpLibraryList()
      if (!response.ok) {
        error.value = response.error
        return
      }
      entries.value = response.entries
      warnings.value = response.warnings
      loaded.value = true
    } catch (reason) {
      // surfaced: the list shows `error` in its Retry alert
      error.value = reason instanceof Error ? reason.message : String(reason)
    } finally {
      loading.value = false
      inflight = null
    }
  })()
  return inflight
}

/** Loads unless a load already succeeded (search uses this). */
function ensureLoaded(): Promise<void> {
  return loaded.value ? Promise.resolve() : load()
}

export function useMcpLibrary(): {
  entries: typeof entries
  warnings: typeof warnings
  loading: typeof loading
  error: typeof error
  load: typeof load
  ensureLoaded: typeof ensureLoaded
} {
  return { entries, warnings, loading, error, load, ensureLoaded }
}
