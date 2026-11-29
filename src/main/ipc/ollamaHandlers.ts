import { ipcMain, shell } from 'electron'
import {
  ollamaService,
  OllamaModelNotFoundError,
  OllamaNotInstalledError,
  OllamaNotReadyError
} from '../services/OllamaService'
import { ollamaDetectService, buildInstallCommand } from '../services/OllamaDetectService'

export function registerOllamaHandlers(): void {
  ipcMain.handle(
    'ollama:generate',
    async (_e, { prompt, model, format }: { prompt: string; model: string; format?: 'json' }) => {
      try {
        return {
          ok: true,
          result: await ollamaService.generate(prompt, model, format ? { format } : undefined)
        }
      } catch (err) {
        // surfaced: returned to the renderer as ok:false with an error payload
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )

  ipcMain.handle(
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

  ipcMain.handle(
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

  ipcMain.on('ollama:chatAbort', (_e, { sessionId }: { sessionId: string }) => {
    ollamaService.abortStream(sessionId)
  })

  ipcMain.handle('ollama:listModels', async () => {
    try {
      return { ok: true, result: await ollamaService.listModels() }
    } catch (err) {
      // surfaced: returned to the renderer as ok:false with an error payload
      return { ok: false, error: errorToPayload(err) }
    }
  })

  // Whether a model supports native tool-calling — gates the agentic Plan mode +
  // selector in the renderer. Failures resolve to false (treat as tool-less).
  ipcMain.handle('ollama:modelCapabilities', async (_e, { model }: { model: string }) => {
    return { tools: await ollamaService.supportsTools(model) }
  })

  ipcMain.handle('ollama:pull', async (event, { model }: { model: string }) => {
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

  ipcMain.on('ollama:pullAbort', (_e, { model }: { model: string }) => {
    ollamaService.abortPull(model)
  })

  ipcMain.handle('ollama:delete', async (_e, { model }: { model: string }) => {
    try {
      await ollamaService.deleteModel(model)
      return { ok: true }
    } catch (err) {
      // surfaced: returned to the renderer as ok:false with an error payload
      return { ok: false, error: errorToPayload(err) }
    }
  })

  ipcMain.handle('ollama:detect', async () => ollamaDetectService.detect())

  ipcMain.handle('ollama:installCommand', async () => buildInstallCommand(process.platform))

  ipcMain.handle('ollama:openExternal', async (_e, url: string) => {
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
