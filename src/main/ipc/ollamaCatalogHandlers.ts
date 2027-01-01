// ollamaCatalogHandlers - the model catalog, trust and evaluation channels.
import { app } from 'electron'
import path from 'node:path'
import { modelKey } from '@shared/catalog/modelName'
import type { EvalChoices, EvalProgress, LedgerTrust } from '@shared/catalog/types'
import type { OllamaError } from '@shared/ollamaRegistry'
import { openSecurityAudit } from '../security/auditLog'
import { runOllamaAbTest } from '../services/ollamaAbRunner'
import { invalidateOllamaCatalogCache, listCatalog } from '../services/OllamaCatalogService'
import { ollamaCatalogStore } from '../services/OllamaCatalogStore'
import { planEvalCycle, runEvalCycle, type EvalCycleDeps } from '../services/ollamaEvalCycle'
import { ollamaHwfitService } from '../services/OllamaHwfitService'
import { ollamaLedger } from '../services/OllamaLedgerService'
import { setModelTrust } from '../services/ollamaPolicy'
import { isLoopbackUrl } from '@shared/ollama'
import { currentDisk, diskLimitsApply } from '../services/ollamaPullGate'
import { assertOllamaEnabled, ollamaService } from '../services/OllamaService'
import { openBlockedModels } from '../services/ollamaYankVerify'
import { settingsService } from '../services/SettingsService'
import { broadcast } from '../services/windowBroadcast'
import { ollamaErrorPayload } from './ollamaErrors'
import { handleIpc, onIpcMessage } from './typedIpc'

type Reply<T> = { ok: true; result: T } | { ok: false; error: OllamaError }

const TRUST_LEVELS: readonly LedgerTrust[] = ['quarantined', 'load-only', 'tools']
const evaluations = new Map<string, AbortController>()
let activeEval: { runId: string; progress: EvalProgress | null } | null = null

async function reply<T>(run: () => Promise<T> | T): Promise<Reply<T>> {
  try {
    assertOllamaEnabled()
    return { ok: true, result: await run() }
  } catch (err) {
    return { ok: false, error: ollamaErrorPayload(err) }
  }
}

const SPACE_CODES = ['OVER_BUDGET', 'UNDER_RESERVE', 'DISK_UNKNOWN']

export function evalCycleDeps(): EvalCycleDeps {
  const deps = ollamaService.pullDeps()
  // The user agreed to this for one server; the address can change while a run is going.
  const assertSameServer = (): void => {
    if (ollamaService.pullDeps().baseUrl === deps.baseUrl) return
    throw new Error('The Ollama address changed since this evaluation started.')
  }
  return {
    baseUrl: deps.baseUrl,
    models: () => ollamaService.listModels(),
    machine: () => ollamaHwfitService.probeMachineForModels(),
    daemonVersion: () => ollamaService.daemonVersion(),
    factsFor: (model) => ollamaService.probeModel(model),
    runAb: runOllamaAbTest,
    deleteModel: async (model, consent) => {
      assertSameServer()
      await ollamaService.deleteModel(model, consent)
    },
    autoEvict: () => settingsService.get('ollama.evalAutoEvict') === true,
    bestBy: () => settingsService.get('ollama.evalBestBy'),
    store: ollamaCatalogStore,
    now: () => new Date().toISOString(),
    downloads: {
      sizeOf: (model) =>
        ollamaCatalogStore.entries().find((e) => modelKey(e.id) === modelKey(model))?.sizeBytes,
      disk: async (models) => {
        if (!diskLimitsApply(deps)) return undefined
        const { managedBytes, freeBytes } = await currentDisk(deps, models)
        const pendingBytes = deps.pendingBytes()
        const remote = !isLoopbackUrl(deps.baseUrl)
        return { ...deps.limits(), managedBytes, pendingBytes, freeBytes, remote }
      },
      room: (models, model, sizeBytes) => currentDisk(deps, models, sizeBytes, model),
      refusal: async (model) => {
        const { decision } = await ollamaService.previewPull(model)
        if (decision.effect !== 'deny' || SPACE_CODES.includes(decision.code)) return undefined
        return [decision.reason, decision.remedy].filter(Boolean).join(' ')
      },
      pull: async (model, signal, onFraction) => {
        assertSameServer()
        const stop = (): void => ollamaService.abortPull(model)
        signal.addEventListener('abort', stop, { once: true })
        try {
          await ollamaService.pullModel(model, (p) => p.fraction >= 0 && onFraction(p.fraction))
        } finally {
          signal.removeEventListener('abort', stop)
        }
      }
    }
  }
}

export function abortEvaluations(): void {
  for (const controller of evaluations.values()) controller.abort()
}

export function registerOllamaCatalogHandlers(): void {
  const userData = app.getPath('userData')
  const dir = path.join(userData, 'ollama-catalog')
  openSecurityAudit(userData)
  ollamaLedger.open(dir, () => ollamaService.pullDeps().baseUrl)
  openBlockedModels(dir)
  ollamaCatalogStore.open(dir)

  handleIpc('ollama:catalogList', (_e, force?: boolean) =>
    reply(() => listCatalog({ force: force === true }))
  )

  handleIpc('ollama:catalogPullPreview', (_e, { model }: { model: string }) =>
    reply(() => ollamaService.previewPull(model))
  )

  handleIpc(
    'ollama:ledgerTrust',
    (_e, { model, trust, digest }: { model: string; trust: LedgerTrust; digest?: string }) =>
      reply(() => {
        if (!TRUST_LEVELS.includes(trust)) throw new Error('Unknown trust level.')
        const entry = setModelTrust(model, trust, digest)
        ollamaService.forgetProbe(model)
        invalidateOllamaCatalogCache()
        return entry
      })
  )

  handleIpc('ollama:evalCyclePlan', (_event, choices: EvalChoices) =>
    reply(async () => (await planEvalCycle(choices, evalCycleDeps())).plan)
  )

  handleIpc('ollama:evalCycleStart', (_event, input: EvalChoices & { runId: string }) =>
    reply(async () => {
      if (evaluations.size > 0) throw new Error('An evaluation is already running.')
      const controller = new AbortController()
      evaluations.set(input.runId, controller)
      activeEval = { runId: input.runId, progress: null }
      try {
        const result = await runEvalCycle(
          {
            ...input,
            signal: controller.signal,
            onProgress: (p) => {
              if (activeEval?.runId === input.runId) activeEval.progress = p
              broadcast('ollama:evalCycleProgress', p)
            }
          },
          evalCycleDeps()
        )
        if (activeEval?.runId === input.runId) activeEval = null
        evaluations.delete(input.runId)
        broadcast('ollama:evalCycleDone', { runId: input.runId, result })
        return result
      } catch (err) {
        if (activeEval?.runId === input.runId) activeEval = null
        evaluations.delete(input.runId)
        broadcast('ollama:evalCycleDone', {
          runId: input.runId,
          result: null,
          error: err instanceof Error ? err.message : String(err)
        })
        throw err
      } finally {
        invalidateOllamaCatalogCache()
      }
    })
  )

  handleIpc('ollama:evalCycleActive', () => reply(() => activeEval))

  onIpcMessage('ollama:evalCycleAbort', (_e, { runId }: { runId: string }) => {
    evaluations.get(runId)?.abort()
  })
}
