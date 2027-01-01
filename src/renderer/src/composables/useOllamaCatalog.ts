// useOllamaCatalog - the renderer's one copy of the model catalog, trust and evaluation state.
import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import type {
  CatalogList,
  CatalogRow,
  EvalChoices,
  EvalPlan,
  EvalProgress,
  EvalResult,
  LedgerTrust
} from '@shared/catalog/types'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { useOllamaModels } from './useOllamaModels'

const catalog = ref<CatalogList | null>(null)
const loading = ref(false)
const loadError = ref('')
const evalRunId = ref('')
const evalProgress = ref<EvalProgress | null>(null)
const evalResult = ref<EvalResult | null>(null)
/** The name the fetch dialog is open for; null while it is closed. */
const fetchTarget = ref<string | null>(null)
/** The model another surface asked the catalog to show. A new object each time, so asking twice works. */
const shownModel = shallowRef<{ id: string } | null>(null)
let request = 0
let subscribed = false
let restored = false

function localModelsOn(): boolean {
  return useSettingsStore().get('ollama.enabled') !== false
}

/** Called by the surfaces that show the catalog, never at launch. */
async function load(opts: { force?: boolean } = {}): Promise<void> {
  if (!localModelsOn()) {
    catalog.value = null
    return
  }
  const mine = ++request
  loading.value = true
  try {
    const res = await window.api.ollamaCatalogList(opts.force)
    if (mine !== request) return
    if (res.ok) catalog.value = res.result
    loadError.value = res.ok ? '' : res.error.message
  } catch (error) {
    if (mine === request) loadError.value = error instanceof Error ? error.message : String(error)
  } finally {
    if (mine === request) loading.value = false
  }
}

async function setTrust(row: CatalogRow, trust: LedgerTrust): Promise<boolean> {
  try {
    const res = await window.api.ollamaLedgerTrust(row.id, trust, row.digest)
    if (!res.ok) throw new Error(res.error.message)
    return true
  } catch (error) {
    notifyError({ title: `Couldn't change trust for ${row.id}`, error })
    return false
  } finally {
    await Promise.all([load(), useOllamaModels().listInstalled()])
  }
}

function subscribeEvaluation(): void {
  if (subscribed) return
  subscribed = true
  window.api.onOllamaEvalCycleProgress((p) => {
    if (p.runId === evalRunId.value) evalProgress.value = p
  })
  window.api.onOllamaEvalCycleDone?.(({ runId, result, error }) => {
    if (runId !== evalRunId.value) return
    if (result) evalResult.value = result
    evalRunId.value = ''
    evalProgress.value = null
    if (!restored) return
    restored = false
    if (error) notifyError({ title: 'The evaluation stopped', error: new Error(error) })
    void load()
  })
}

async function hydrateEvaluation(): Promise<void> {
  try {
    subscribeEvaluation()
    if (evalRunId.value) return
    const res = await window.api.ollamaEvalCycleActive?.()
    if (evalRunId.value) return
    if (res && !res.ok) throw new Error(res.error.message)
    if (res?.result) {
      restored = true
      evalRunId.value = res.result.runId
      evalProgress.value = res.result.progress
    }
  } catch (error) {
    // Nobody pressed anything, so no toast: a run in progress still finishes in main.
    console.warn('[ollama:eval] could not check for a running evaluation', error)
  }
}

/** Copies: a reactive array can't be cloned across IPC. */
function plainChoices({ candidates, agreedEvictions, agreedPulls = [] }: EvalChoices): EvalChoices {
  return {
    candidates: [...candidates],
    agreedEvictions: [...agreedEvictions],
    agreedPulls: [...agreedPulls]
  }
}

/** The steps a run would take. Changes nothing, and throws when there is no answer. */
async function planEvaluation(choices: EvalChoices): Promise<EvalPlan> {
  const res = await window.api.ollamaEvalCyclePlan(plainChoices(choices))
  if (!res.ok) throw new Error(res.error.message)
  return res.result
}

async function startEvaluation(choices: EvalChoices): Promise<void> {
  if (evalRunId.value) return
  subscribeEvaluation()
  restored = false
  const runId = `eval-${Date.now().toString(36)}`
  evalRunId.value = runId
  evalProgress.value = null
  evalResult.value = null
  try {
    const res = await window.api.ollamaEvalCycleStart({ runId, ...plainChoices(choices) })
    if (!res.ok) throw new Error(res.error.message)
    evalResult.value = res.result
  } catch (error) {
    notifyError({ title: 'The evaluation stopped', error })
  } finally {
    evalRunId.value = ''
    evalProgress.value = null
    await load()
  }
}

function abortEvaluation(): void {
  if (evalRunId.value) window.api.ollamaEvalCycleAbort(evalRunId.value)
}

const quarantined = computed(() =>
  (catalog.value?.rows ?? []).filter((r) => r.ledger && r.installed === true && r.trust !== 'tools')
)

export function useOllamaCatalog(): {
  catalog: Ref<CatalogList | null>
  loading: Ref<boolean>
  loadError: Ref<string>
  quarantined: ComputedRef<CatalogRow[]>
  evalRunId: Ref<string>
  evalProgress: Ref<EvalProgress | null>
  evalResult: Ref<EvalResult | null>
  fetchTarget: Ref<string | null>
  shownModel: Ref<{ id: string } | null>
  load: typeof load
  setTrust: typeof setTrust
  planEvaluation: typeof planEvaluation
  startEvaluation: typeof startEvaluation
  abortEvaluation: typeof abortEvaluation
  hydrateEvaluation: typeof hydrateEvaluation
} {
  return {
    catalog,
    loading,
    loadError,
    quarantined,
    evalRunId,
    evalProgress,
    evalResult,
    fetchTarget,
    shownModel,
    load,
    setTrust,
    planEvaluation,
    startEvaluation,
    abortEvaluation,
    hydrateEvaluation
  }
}
