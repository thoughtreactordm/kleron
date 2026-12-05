import { shell } from 'electron'
import {
  ollamaService,
  OllamaModelNotFoundError,
  OllamaNotInstalledError,
  OllamaNotReadyError
} from '../services/OllamaService'
import { ollamaDetectService, buildInstallCommand } from '../services/OllamaDetectService'
import { handleIpc, onIpcMessage } from './typedIpc'
import { ollamaRuntimeFor } from '../services/ollamaRuntime'
import { toOllamaWire } from '@shared/ollamaRuntime'

export function registerOllamaHandlers(): void {
  handleIpc(
    'ollama:generate',
    async (
      _e,
      {
        prompt,
        model,
        format,
        images
      }: { prompt: string; model: string; format?: 'json'; images?: string[] }
    ) => {
      try {
        // Helper features (titles, tab names, commit drafts) run on the `helper` surface with
        // reasoning off unless a profile says otherwise; images go only to a vision model.
        const rt = await ollamaRuntimeFor(model, 'helper', { think: false })
        const vision = images?.length ? (await ollamaService.probeModel(model)).vision : false
        return {
          ok: true,
          result: await ollamaService.generate(prompt, model, {
            ...(format && { format }),
            ...(vision && { images }),
            wire: toOllamaWire(rt)
          })
        }
      } catch (err) {
        // surfaced: returned to the renderer as ok:false with an error payload
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )

  handleIpc(
    'ollama:chat',
    async (
      _e,
      {
        messages,
        model,
        format
      }: { messages: Array<{ role: string; content: string }>; model: string; format?: 'json' }
    ) => {
      try {
        return {
          ok: true,
          result: await ollamaService.chat(messages, model, format ? { format } : undefined)
        }
      } catch (err) {
        // surfaced: returned to the renderer as ok:false with an error payload
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )

  handleIpc(
    'ollama:chatStream',
    async (
      event,
      {
        sessionId,
        messages,
        model,
        numCtx
      }: {
        sessionId: string
        messages: Array<{ role: string; content: string }>
        model: string
        numCtx?: number
      }
    ) => {
      try {
        await ollamaService.chatStream(
          sessionId,
          messages,
          model,
          (token) => {
            if (!event.sender.isDestroyed()) {
              event.sender.send('ollama:chatToken', { sessionId, token })
            }
          },
          numCtx ? { numCtx } : undefined
        )
        if (!event.sender.isDestroyed()) {
          event.sender.send('ollama:chatToken', { sessionId, token: '', done: true })
        }
        return { ok: true }
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          return { ok: true, aborted: true }
        }
        // surfaced: returned to the renderer as ok:false with an error payload
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )

  onIpcMessage('ollama:chatAbort', (_e, { sessionId }: { sessionId: string }) => {
    ollamaService.abortStream(sessionId)
  })

  handleIpc('ollama:listModels', async () => {
    try {
      return { ok: true, result: await ollamaService.listModels() }
    } catch (err) {
      // surfaced: returned to the renderer as ok:false with an error payload
      return { ok: false, error: errorToPayload(err) }
    }
  })

  // Whether a model supports native tool-calling — gates the agentic Plan mode +
  // selector in the renderer — plus the facts the runtime-profile editor bounds its
  // fields by. Failures resolve to tool-less with no facts.
  handleIpc('ollama:modelCapabilities', async (_e, { model }: { model: string }) => {
    const { tools, thinking, contextLength, layerCount } = await ollamaService.probeModel(model)
    return { tools, thinking, contextLength, layerCount }
  })

  handleIpc('ollama:pull', async (event, { model }: { model: string }) => {
    try {
      await ollamaService.pullModel(model, (p) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('ollama:pullProgress', p)
        }
      })
      return { ok: true }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        return { ok: true, aborted: true }
      }
      // surfaced: returned to the renderer as ok:false with an error payload
      return { ok: false, error: errorToPayload(err) }
    }
  })

  onIpcMessage('ollama:pullAbort', (_e, { model }: { model: string }) => {
    ollamaService.abortPull(model)
  })

  handleIpc('ollama:delete', async (_e, { model }: { model: string }) => {
    try {
      await ollamaService.deleteModel(model)
      return { ok: true }
    } catch (err) {
      // surfaced: returned to the renderer as ok:false with an error payload
      return { ok: false, error: errorToPayload(err) }
    }
  })

  handleIpc('ollama:detect', async () => ollamaDetectService.detect())

  handleIpc('ollama:installCommand', async () => buildInstallCommand(process.platform))

  handleIpc('ollama:openExternal', async (_e, url: string) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Only HTTP(S) links can be opened')
    }
    await shell.openExternal(parsed.toString())
  })
}

function errorToPayload(err: unknown): { type: string; message: string; model?: string } {
  if (err instanceof OllamaModelNotFoundError) {
    return { type: 'MODEL_NOT_FOUND', message: err.message, model: err.model }
  }
  if (err instanceof OllamaNotInstalledError) {
    return { type: 'NOT_INSTALLED', message: err.message }
  }
  if (err instanceof OllamaNotReadyError) {
    return { type: 'NOT_READY', message: err.message }
  }
  if (err instanceof Error && err.name === 'TimeoutError') {
    return { type: 'TIMEOUT', message: 'Ollama did not respond within 60 seconds' }
  }
  return { type: 'UNKNOWN', message: err instanceof Error ? err.message : String(err) }
}
