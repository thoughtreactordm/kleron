// ---------------------------------------------------------------------------
// Extraction backends (WS5-7 / AX2) — electron-bound engine selector.
// ---------------------------------------------------------------------------
// The one-shot extraction call runs through a configurable engine, chosen by
// `professor.extraction.backend`:
//   - 'local' → a local Ollama model via native /api/chat (never /v1; num_ctx
//     control matters — see OllamaService). Model resolves from the
//     ollama.models.professor feature override, then the default ollama.model.
//   - 'cli'   → a one-shot invocation of a CLI agent, reusing that agent's own
//     auth (no API keys stored by Kleron). CLI flags are brand-specific and are
//     NEVER copied across brands — each brand has its own verified arg builder.
//
// Only the parts that can be verified are implemented: Claude's print mode
// (`-p --output-format text`, verified on the installed CLI). Other brands
// throw a clear, surfaced error until their one-shot flags are verified against
// a live run — shipping guessed flags is worse than an honest "not configured".
// ---------------------------------------------------------------------------

import { spawn } from 'child_process'
import { ollamaService } from '../../OllamaService'
import { settingsService } from '../../SettingsService'
import { resolveLoginShellPATH } from '../../shells'
import { EXTRACTION_DEFAULTS, type ExtractionModelMessage } from './types'

export type ExtractionBackendId = 'local' | 'cli'

/** A backend failure the service maps to a `model-error` run result. */
export class ExtractionBackendError extends Error {
  constructor(
    public readonly kind: 'no-model' | 'spawn-failed' | 'empty-output' | 'unsupported-brand',
    message: string
  ) {
    super(message)
    this.name = 'ExtractionBackendError'
  }
}

function resolveBackendId(): ExtractionBackendId {
  return settingsService.get('professor.extraction.backend') === 'cli' ? 'cli' : 'local'
}

// ── Local (Ollama) ───────────────────────────────────────────────────────────

/** The Ollama model for extraction: professor override → default → none. */
export function resolveLocalModel(): string | null {
  const models = settingsService.get('ollama.models') as Record<string, string> | undefined
  const feature = models?.professor?.trim()
  if (feature) return feature
  const base = (settingsService.get('ollama.model') as string | undefined)?.trim()
  return base || null
}

async function runLocal(messages: ExtractionModelMessage[]): Promise<string> {
  const model = resolveLocalModel()
  if (!model) {
    throw new ExtractionBackendError('no-model', 'No Ollama model is configured for extraction.')
  }
  return ollamaService.chat(messages, model, {
    format: 'json',
    timeoutMs: EXTRACTION_DEFAULTS.requestTimeoutMs
  })
}

// ── CLI one-shot ───────────────────────────────────────────────────────────

/** The CLI brand used for `cli`-backend extraction (Claude only, for now). */
const CLI_BRAND = 'claude'

interface CliInvocation {
  command: string
  args: string[]
  /** Combined prompt written to stdin. */
  stdin: string
}

/**
 * Build the one-shot invocation for a brand. Flags are brand-specific and
 * verified against the installed CLI — do NOT reuse another brand's flags here.
 */
function buildCliInvocation(brand: string, messages: ExtractionModelMessage[]): CliInvocation {
  const system = messages.find((m) => m.role === 'system')?.content ?? ''
  const user = messages.find((m) => m.role === 'user')?.content ?? ''

  if (brand === 'claude') {
    // Verified: `-p/--print` non-interactive; `--output-format text` prints the
    // raw reply; `--append-system-prompt` layers our framing; prompt on stdin.
    const model = (
      settingsService.get('ollama.models') as Record<string, string> | undefined
    )?.professor // reuse the same override slot for a CLI model id, if the user set one
      ?.trim()
    const args = ['-p', '--output-format', 'text', '--append-system-prompt', system]
    if (model) args.push('--model', model)
    return { command: 'claude', args, stdin: user }
  }

  throw new ExtractionBackendError(
    'unsupported-brand',
    `Extraction via the ${brand} CLI is not configured yet. Use the local backend or Claude.`
  )
}

function runCli(messages: ExtractionModelMessage[]): Promise<string> {
  const { command, args, stdin } = buildCliInvocation(CLI_BRAND, messages)
  const loginPath = resolveLoginShellPATH()
  const env = { ...process.env, ...(loginPath ? { PATH: loginPath } : {}) }

  return new Promise<string>((resolve, reject) => {
    let proc: ReturnType<typeof spawn>
    try {
      proc = spawn(command, args, { env })
    } catch (err) {
      reject(
        new ExtractionBackendError(
          'spawn-failed',
          `Failed to launch ${command}: ${err instanceof Error ? err.message : String(err)}`
        )
      )
      return
    }

    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      proc.kill('SIGKILL')
      reject(new ExtractionBackendError('spawn-failed', `${command} timed out.`))
    }, EXTRACTION_DEFAULTS.requestTimeoutMs)

    proc.stdout?.on('data', (chunk) => {
      stdout += chunk.toString()
    })
    proc.stderr?.on('data', (chunk) => {
      stderr += chunk.toString()
    })
    proc.on('error', (err) => {
      clearTimeout(timer)
      reject(new ExtractionBackendError('spawn-failed', `${command} failed: ${err.message}`))
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        reject(
          new ExtractionBackendError(
            'spawn-failed',
            `${command} exited with code ${code}: ${stderr.trim().slice(0, 300)}`
          )
        )
        return
      }
      if (!stdout.trim()) {
        reject(new ExtractionBackendError('empty-output', `${command} produced no output.`))
        return
      }
      resolve(stdout)
    })

    proc.stdin?.end(stdin)
  })
}

// ── Dispatch ───────────────────────────────────────────────────────────────

/** Run the extraction messages through the configured backend, returning raw text. */
export async function runExtractionBackend(messages: ExtractionModelMessage[]): Promise<string> {
  return resolveBackendId() === 'cli' ? runCli(messages) : runLocal(messages)
}
