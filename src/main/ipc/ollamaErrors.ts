// ollamaErrors - one error shape for every Ollama channel.
import type { OllamaError } from '@shared/ollamaRegistry'
import { SecurityDeniedError } from '../security/securityGate'
import {
  OllamaDisabledError,
  OllamaModelNotFoundError,
  OllamaNotInstalledError,
  OllamaNotReadyError,
  OllamaUnreachableError
} from '../services/OllamaService'

export function ollamaErrorPayload(err: unknown): OllamaError {
  if (err instanceof SecurityDeniedError) {
    return { type: err.decision.code, message: err.message, model: err.decision.subject }
  }
  if (err instanceof OllamaDisabledError) {
    return { type: 'OLLAMA_DISABLED', message: err.message }
  }
  if (err instanceof OllamaModelNotFoundError) {
    return { type: 'MODEL_NOT_FOUND', message: err.message, model: err.model }
  }
  if (err instanceof OllamaNotInstalledError) {
    return { type: 'NOT_INSTALLED', message: err.message }
  }
  if (err instanceof OllamaNotReadyError) {
    return { type: 'NOT_READY', message: err.message }
  }
  if (err instanceof OllamaUnreachableError) {
    return { type: 'UNREACHABLE', message: err.message }
  }
  if (err instanceof Error && err.name === 'TimeoutError') {
    return { type: 'TIMEOUT', message: 'Ollama did not respond in time. Try again.' }
  }
  return { type: 'UNKNOWN', message: err instanceof Error ? err.message : String(err) }
}
