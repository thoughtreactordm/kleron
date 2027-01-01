import { shell } from 'electron'
import { ollamaBaseUrl, ollamaKeepAliveValue } from '@shared/ollama'
import { isOllamaEnabled, ollamaService, OllamaDisabledError } from '../services/OllamaService'
import { abortEvaluations, registerOllamaCatalogHandlers } from './ollamaCatalogHandlers'
import { ollamaErrorPayload as errorToPayload } from './ollamaErrors'
import { ollamaDetectService, buildInstallCommand } from '../services/OllamaDetectService'
import { handleIpc, onIpcMessage } from './typedIpc'
import { loadedNumCtx, ollamaRuntimeFor } from '../services/ollamaRuntime'
import { delegateCtxSettingValue, toOllamaWire } from '@shared/ollamaRuntime'
import { ollamaHwfitService } from '../services/OllamaHwfitService'
import { invalidateOllamaCatalogCache } from '../services/OllamaCatalogService'
import { broadcast } from '../services/windowBroadcast'
import { isModelLoadable } from '../services/ollamaPolicy'
import {
  exportAbRun,
  listAbRuns,
  readAbRun,
  runOllamaAbTest,
  saveAbRun
} from '../services/ollamaAbRunner'
import { settingsService } from '../services/SettingsService'
import { recordDiagnostic } from '../diagnostics/record'
import { getCurrentProjectPath } from '../services/projectState'
import type { AbCellSpec, AbTaskSpec } from '@shared/ollamaHwfit'

/** Room for a title or a commit message after the prompt. */
const HELPER_ANSWER_TOKENS = 1024

/**
 * The context the model is loaded with, so a helper call doesn't make Ollama reload it. Only when
 * the prompt fits: Ollama cuts one that doesn't without saying so.
 */
async function helperNumCtx(model: string, prompt: string): Promise<number | undefined> {
  const configured = delegateCtxSettingValue(settingsService.get('ollama.numCtx'))
  const need = Math.ceil(Buffer.byteLength(prompt) / 3) + HELPER_ANSWER_TOKENS
  return (await loadedNumCtx(model, Math.min(need, configured ?? need))) ?? configured
}

export function registerOllamaHandlers(): void {
  const reply = async <T>(
    run: () => Promise<T>
  ): Promise<{ ok: true; result: T } | { ok: false; error: ReturnType<typeof errorToPayload> }> => {
    try {
      return { ok: true, result: await run() }
    } catch (err) {
      return { ok: false, error: errorToPayload(err) }
    }
  }

  handleIpc(
    'ollama:generate',
    (
      _e,
      {
        prompt,
        model,
        format,
        images
      }: { prompt: string; model: string; format?: 'json'; images?: string[] }
    ) =>
      reply(async () => {
        // Titles, tab names and commit drafts don't need thinking, unless a profile turns it on.
        const rt = await ollamaRuntimeFor(model, 'helper', {
          think: false,
          numCtx: await helperNumCtx(model, prompt),
          keepAlive: ollamaKeepAliveValue(settingsService.get('ollama.keepAlive'))
        })
        const vision = images?.length ? (await ollamaService.probeModel(model)).vision : false
        return ollamaService.generate(prompt, model, {
          ...(format && { format }),
          ...(vision && { images }),
          wire: toOllamaWire(rt)
        })
      })
  )

  handleIpc('ollama:listModels', () =>
    reply(async () => {
      const models = await ollamaService.listModels()
      return models.map((m) => ({ ...m, quarantined: !isModelLoadable(m.name) }))
    })
  )

  handleIpc('ollama:modelCapabilities', async (_e, { model }: { model: string }) => {
    const { tools, thinking, thinkLevels, contextLength, layerCount } =
      await ollamaService.probeModel(model)
    return { tools, thinking, thinkLevels, contextLength, layerCount }
  })

  handleIpc(
    'ollama:pull',
    async (event, { model, overrideToken }: { model: string; overrideToken?: string }) => {
      try {
        await ollamaService.pullModel(
          model,
          (p) => {
            if (!event.sender.isDestroyed()) {
              event.sender.send('ollama:pullProgress', p)
            }
          },
          'user',
          { ...(typeof overrideToken === 'string' && { overrideToken }) }
        )
        invalidateOllamaCatalogCache()
        return { ok: true }
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          invalidateOllamaCatalogCache()
          return { ok: true, aborted: true }
        }
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )

  onIpcMessage('ollama:pullAbort', (_e, { model }: { model: string }) => {
    ollamaService.abortPull(model)
  })

  handleIpc('ollama:delete', async (_e, { model }: { model: string }) => {
    try {
      await ollamaService.deleteModel(model)
      invalidateOllamaCatalogCache()
      return { ok: true }
    } catch (err) {
      return { ok: false, error: errorToPayload(err) }
    }
  })

  const abControllers = new Map<string, AbortController>()
  const abProgressByRun = new Map<
    string,
    { cellIndex: number; taskId: string; done: boolean } | null
  >()

  let lastOllamaSettings = ''
  settingsService.onChange((settings) => {
    const subset = JSON.stringify(
      Object.fromEntries(
        Object.entries(settings ?? {}).filter(([key]) => key.startsWith('ollama.'))
      )
    )
    if (subset !== lastOllamaSettings) {
      lastOllamaSettings = subset
      invalidateOllamaCatalogCache()
    }
    if (isOllamaEnabled()) return
    ollamaService.abortAll()
    for (const controller of abControllers.values()) controller.abort()
    abortEvaluations()
  })

  registerOllamaCatalogHandlers()

  handleIpc('ollama:detect', async () => ollamaDetectService.detect())

  handleIpc('ollama:installCommand', async () => buildInstallCommand(process.platform))

  handleIpc('ollama:openExternal', async (_e, url: string) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Only HTTP(S) links can be opened')
    }
    await shell.openExternal(parsed.toString())
  })

  handleIpc('ollama:hwfit', async () => ollamaHwfitService.recommend())

  handleIpc(
    'ollama:abRun',
    async (
      _event,
      {
        runId,
        cells,
        tasks,
        blind
      }: { runId: string; cells: AbCellSpec[]; tasks: AbTaskSpec[]; blind?: boolean }
    ) => {
      if (!isOllamaEnabled()) {
        return {
          ok: false as const,
          error: { type: 'OLLAMA_DISABLED', message: new OllamaDisabledError().message }
        }
      }
      if (abControllers.size > 0) {
        return {
          ok: false as const,
          error: {
            type: 'AB_ALREADY_RUNNING',
            message: 'An A/B test is already running.'
          }
        }
      }
      const controller = new AbortController()
      abControllers.set(runId, controller)
      abProgressByRun.set(runId, null)
      try {
        let profiles: unknown
        try {
          profiles = settingsService.get('ollama.modelProfiles')
        } catch {
          profiles = undefined
        }
        const record = await runOllamaAbTest({
          id: runId,
          baseUrl: ollamaBaseUrl(settingsService.get('ollama.baseUrl')),
          cells,
          tasks,
          profiles,
          blind: blind === true,
          signal: controller.signal,
          factsFor: async (model) => {
            const p = await ollamaService.probeModel(model)
            return {
              contextLength: p.contextLength,
              thinking: p.thinking,
              thinkLevels: p.thinkLevels,
              layerCount: p.layerCount
            }
          },
          onProgress: (p) => {
            abProgressByRun.set(runId, p)
            broadcast('ollama:abProgress', { runId, ...p })
          }
        })
        let saved = true
        try {
          await saveAbRun(record)
        } catch (err) {
          saved = false
          recordDiagnostic({
            src: 'main',
            level: 'warn',
            tag: 'ollama:ab',
            msg: 'could not save A/B run',
            data: { runId, error: err instanceof Error ? err.message : String(err) }
          })
        }
        broadcast('ollama:abDone', { runId, record, saved })
        return { ok: true as const, result: record, saved }
      } catch (err) {
        broadcast('ollama:abDone', {
          runId,
          record: null,
          saved: false,
          error: err instanceof Error ? err.message : String(err)
        })
        return {
          ok: false as const,
          error: {
            type: 'AB_RUN_FAILED',
            message: err instanceof Error ? err.message : String(err)
          }
        }
      } finally {
        abControllers.delete(runId)
        abProgressByRun.delete(runId)
      }
    }
  )

  onIpcMessage('ollama:abAbort', (_e, { runId }: { runId: string }) => {
    abControllers.get(runId)?.abort()
  })

  handleIpc('ollama:abActive', async () => {
    const entries = [...abProgressByRun.entries()]
    const last = entries.at(-1)
    return { ok: true as const, result: last ? { runId: last[0], progress: last[1] } : null }
  })

  handleIpc('ollama:abList', async () => listAbRuns())

  handleIpc('ollama:abRead', async (_e, { runId }: { runId: string }) => readAbRun(runId))

  handleIpc(
    'ollama:abExport',
    async (_e, { runId, overwrite }: { runId: string; overwrite?: boolean }) => {
      try {
        const pmRoot = getCurrentProjectPath()
        if (!pmRoot) throw new Error('No project is open — open a workspace to export into.')
        const result = await exportAbRun(runId, pmRoot, { overwrite: overwrite === true })
        return { ok: true as const, result }
      } catch (err) {
        return {
          ok: false as const,
          error: {
            type: 'AB_EXPORT_FAILED',
            message: err instanceof Error ? err.message : String(err)
          }
        }
      }
    }
  )
}
