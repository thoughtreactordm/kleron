// ---------------------------------------------------------------------------
// useOllamaModels — the single renderer seam for the Ollama model marketplace
// ---------------------------------------------------------------------------
//
// Browse/search hits the third-party ollamadb.dev API (via the main process);
// pull/delete/list talk to the local Ollama daemon. Pull progress is streamed
// over IPC and routed into a module-level reactive store keyed by the pulled
// model identifier, so the marketplace UI and any other consumer stay in sync
// regardless of which component is mounted (mirrors useSpeechToText).
//
// After any successful pull or delete we refresh the canonical installed list,
// so the AgentSelectorBar brand menu (which synthesizes an AgentConfig per
// installed model) and the Settings dropdowns reflect the change immediately.

import { reactive, ref } from 'vue'
import type { OllamaInstallCommand, OllamaPullProgress, OllamaStatus } from '@shared/ollamaRegistry'
import { notifyError } from '@renderer/utils/notifyError'
import { createModelCatalogStore } from './createModelCatalogStore'

export interface InstalledModel {
  name: string
  size: number
  modified_at: string
}

interface PullState {
  status: 'pulling' | 'error'
  progress: OllamaPullProgress | null
  error: string | null
}

// Per-model-identifier pull state (e.g. "llama3.2:3b" → { pulling, progress }).
const pulls = reactive<Record<string, PullState>>({})

const installed = ref<InstalledModel[]>([])
const installedLoaded = ref(false)
const installedError = ref(false)
const status = ref<OllamaStatus | null>(null)

// Per-model native tool-call support (from `/api/show`), cached reactively so the
// composer can gate the agentic Plan mode + selector on it without re-probing.
const toolSupport = reactive<Record<string, boolean>>({})

/** Probe + cache a model's tool support (no-op if already known). Returns it. */
async function ensureToolSupport(model: string): Promise<boolean> {
  if (model in toolSupport) return toolSupport[model]
  try {
    const { tools } = await window.api.ollamaModelCapabilities(model)
    toolSupport[model] = tools
    return tools
  } catch {
    return false // transient failure — leave uncached so a later select retries
  }
}

/** Cached tool-support answer for a model (false until probed by ensureToolSupport). */
function supportsTools(model: string): boolean {
  return toolSupport[model] === true
}

// Lazily wire the progress subscription once; a progress event only fires
// during an active pull, so routing it into `pulls` is always safe.
let unsubscribeProgress: (() => void) | null = null
function ensureProgressSubscription(): void {
  if (unsubscribeProgress) return
  unsubscribeProgress = window.api.onOllamaPullProgress((p) => {
    const entry = pulls[p.model]
    if (entry) entry.progress = p
  })
}

const installedStore = createModelCatalogStore({
  name: 'ollama installed models',
  fetch: () => {
    installedError.value = false
    return window.api.ollamaListModels()
  },
  apply: (res) => {
    if (res.ok) {
      installed.value = [...res.result].sort((a, b) => a.name.localeCompare(b.name))
      installedLoaded.value = true
    } else {
      installedError.value = true
    }
  },
  fail: () => {
    installedError.value = true
  }
})
const installedLoading = installedStore.loading

/** Re-read the daemon's installed list (after a pull or delete, or on demand). */
function listInstalled(): Promise<void> {
  return installedStore.load(true)
}

async function detect(): Promise<OllamaStatus> {
  const result = await window.api.ollamaDetect()
  status.value = result
  return result
}

function isInstalled(name: string): boolean {
  return installed.value.some((m) => m.name === name || m.name === `${name}:latest`)
}

function isPulling(model: string): boolean {
  return pulls[model]?.status === 'pulling'
}

/**
 * Pull a model by its full identifier (with optional `:tag`). Refreshes the
 * installed list and the chat store on success. Guards against a duplicate
 * concurrent pull of the same identifier.
 */
async function pull(model: string): Promise<void> {
  if (isPulling(model)) return
  ensureProgressSubscription()
  pulls[model] = { status: 'pulling', progress: null, error: null }
  // Stop deletes the entry and a new pull of the same model replaces it, so a late
  // result only touches the entry this call made.
  const entry = pulls[model]
  const current = (): boolean => pulls[model] === entry

  try {
    const res = await window.api.ollamaPull(model)
    if (res.ok) {
      // Refresh before dropping the entry, so the pulling row turns into the installed
      // row instead of vanishing until the list comes back.
      if (!res.aborted) await listInstalled()
      if (current()) delete pulls[model]
    } else if (current()) {
      pulls[model] = { status: 'error', progress: null, error: res.error.message }
    }
  } catch (err) {
    if (!current()) return
    pulls[model] = {
      status: 'error',
      progress: null,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

function abortPull(model: string): void {
  window.api.ollamaPullAbort(model)
  delete pulls[model]
}

function dismissPullError(model: string): void {
  if (pulls[model]?.status === 'error') delete pulls[model]
}

async function deleteModel(model: string): Promise<boolean> {
  const res = await window.api.ollamaDelete(model)
  if (res.ok) {
    await listInstalled()
    return true
  }
  return false
}

async function installCommand(): Promise<OllamaInstallCommand> {
  return window.api.ollamaInstallCommand()
}

function openExternal(url: string): void {
  window.api.ollamaOpenExternal(url).catch((error: unknown) => {
    notifyError({ title: "Couldn't open the Ollama link", error })
  })
}

export function useOllamaModels(): {
  installed: typeof installed
  installedLoaded: typeof installedLoaded
  installedLoading: typeof installedLoading
  installedError: typeof installedError
  status: typeof status
  pulls: typeof pulls
  listInstalled: typeof listInstalled
  detect: typeof detect
  isInstalled: typeof isInstalled
  isPulling: typeof isPulling
  pull: typeof pull
  abortPull: typeof abortPull
  dismissPullError: typeof dismissPullError
  deleteModel: typeof deleteModel
  installCommand: typeof installCommand
  openExternal: typeof openExternal
  ensureToolSupport: typeof ensureToolSupport
  supportsTools: typeof supportsTools
} {
  return {
    installed,
    installedLoaded,
    installedLoading,
    installedError,
    status,
    pulls,
    listInstalled,
    detect,
    isInstalled,
    isPulling,
    pull,
    abortPull,
    dismissPullError,
    deleteModel,
    installCommand,
    openExternal,
    ensureToolSupport,
    supportsTools
  }
}
