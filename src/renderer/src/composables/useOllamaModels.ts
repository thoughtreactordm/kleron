// Marketplace seam: browse uses the ollamadb.dev API via the main process; pull, delete and list
// talk to the local Ollama daemon. Pull progress streams over IPC into a module-level store keyed
// by model id. A successful pull or delete refreshes the installed list so menus update at once.

import { reactive, ref } from 'vue'
import type { OllamaInstallCommand, OllamaPullProgress, OllamaStatus } from '@shared/ollamaRegistry'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import { ollamaThinkEfforts } from '@shared/ollamaRuntime'
import { swallowTransient } from '@shared/errorStrategy'
import { notifyError } from '@renderer/utils/notifyError'
import { useSettingsStore } from '@renderer/stores/settings'
import { createModelCatalogStore } from './createModelCatalogStore'

export interface InstalledModel {
  name: string
  size: number
  modified_at: string
  /** Kleron refuses to run it until the user reviews it. */
  quarantined?: boolean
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
const thinkEfforts = reactive<Record<string, ReasoningEffort[]>>({})

async function ensureToolSupport(model: string): Promise<boolean> {
  if (model in toolSupport) return toolSupport[model]
  if (!localModelsOn()) return false
  try {
    return await probe(model)
  } catch {
    return false // transient failure — leave uncached so a later select retries
  }
}

async function probe(model: string): Promise<boolean> {
  const { tools, thinking, thinkLevels } = await window.api.ollamaModelCapabilities(model)
  thinkEfforts[model] = ollamaThinkEfforts({ thinking, thinkLevels })
  toolSupport[model] = tools
  return tools
}

/** A trust change, a new pull or Ollama coming back can change what a model may do. */
function refreshToolSupport(): void {
  for (const model of Object.keys(toolSupport)) {
    probe(model).catch(swallowTransient(undefined, 'ollama capabilities'))
  }
}

/** Cached tool-support answer for a model (false until probed by ensureToolSupport). */
function supportsTools(model: string): boolean {
  return toolSupport[model] === true
}

/** The model's thinking choices; empty until probed by ensureToolSupport. */
function thinkEffortsFor(model: string): ReasoningEffort[] {
  return thinkEfforts[model] ?? []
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
      refreshToolSupport()
    } else {
      installedError.value = true
    }
  },
  fail: () => {
    installedError.value = true
  }
})
const installedLoading = installedStore.loading

function localModelsOn(): boolean {
  return useSettingsStore().get('ollama.enabled') !== false
}

/** Re-read the daemon's installed list (after a pull, a delete or a trust change, or on demand). */
function listInstalled(): Promise<void> {
  if (!localModelsOn()) {
    installed.value = []
    installedLoaded.value = false
    installedError.value = false
    return Promise.resolve()
  }
  return installedStore.load(true)
}

/** List the installed models once, the first time something needs them. */
function ensureModelsLoaded(): void {
  if (localModelsOn() && !installedLoaded.value) void installedStore.load()
}

async function detect(): Promise<OllamaStatus> {
  if (!localModelsOn()) {
    status.value = { installed: false, running: false, disabled: true }
    return status.value
  }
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
async function pull(model: string, opts: { overrideToken?: string } = {}): Promise<void> {
  if (isPulling(model)) return
  ensureProgressSubscription()
  pulls[model] = { status: 'pulling', progress: null, error: null }
  // Stop deletes the entry and a new pull of the same model replaces it, so a late
  // result only touches the entry this call made.
  const entry = pulls[model]
  const current = (): boolean => pulls[model] === entry

  try {
    const res = await window.api.ollamaPull(model, opts.overrideToken)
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
  ensureModelsLoaded: typeof ensureModelsLoaded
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
  thinkEffortsFor: typeof thinkEffortsFor
} {
  return {
    installed,
    installedLoaded,
    installedLoading,
    installedError,
    status,
    pulls,
    listInstalled,
    ensureModelsLoaded,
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
    supportsTools,
    thinkEffortsFor
  }
}
