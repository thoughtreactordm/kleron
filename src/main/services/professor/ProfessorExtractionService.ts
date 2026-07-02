// ---------------------------------------------------------------------------
// ProfessorExtractionService (WS5-6 / AX1) — deterministic lesson extraction.
// ---------------------------------------------------------------------------
// Given a conversation, this service runs the deterministic auto-extraction
// pass: read the transcript past the watermark → condense → one-shot LLM call →
// parse/validate/dedup → record survivors as PENDING lessons → advance the
// watermark. It is the electron-bound orchestrator; all pure logic lives in
// ./extraction/* (condense, prompt, parse) and is unit-tested there.
//
// AX1 hard-codes the LLM backend to Ollama's native /api/chat one-shot (never
// /v1 — see OllamaService). AX2 swaps `callModel` for a configurable
// local|cli selector; AX3 wires the session-close / idle triggers that call
// `extractForConversation`; AX4 promotes the tunables in EXTRACTION_DEFAULTS to
// settings. See docs/specs/professor-auto-extraction.md.
//
// projectId scope: recordLesson stamps the CURRENTLY-OPEN project. Extraction
// is expected to run for the active project (the AX3 triggers guarantee this),
// so passing that conversation's projectPath keeps the transcript read and the
// recorded lesson's scope consistent.
// ---------------------------------------------------------------------------

import {
  getMessagesByConversation,
  getExtractionWatermark,
  setExtractionWatermark
} from '../ChatDatabase'
import { professorService } from '../ProfessorService'
import { ollamaService } from '../OllamaService'
import { settingsService } from '../SettingsService'
import { condenseTranscript } from './extraction/condense'
import { buildExtractionMessages } from './extraction/prompt'
import { parseExtractionResponse } from './extraction/parse'
import { EXTRACTION_DEFAULTS, type ExtractionModelMessage } from './extraction/types'

export interface ExtractionRunResult {
  status: 'extracted' | 'skipped' | 'error'
  /** Machine-readable reason when status is `skipped` or `error`. */
  reason?:
    | 'disabled'
    | 'no-new-messages'
    | 'too-few-messages'
    | 'no-agent-content'
    | 'no-model'
    | 'model-error'
    | 'already-running'
  recordedCount: number
  candidateCount: number
  watermarkFrom: number
  watermarkTo: number
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return Math.max(min, Math.min(max, n))
}

export class ProfessorExtractionService {
  /** Conversations with an extraction in flight — prevents overlapping runs. */
  private readonly inFlight = new Set<string>()

  /** Whether auto-extraction is switched on (Professor master gate + extraction gate). */
  isEnabled(): boolean {
    return (
      settingsService.get('professor.enabled') === true &&
      settingsService.get('professor.extraction.enabled') === true
    )
  }

  private minNewUserMessages(): number {
    return clampInt(
      settingsService.get('professor.extraction.minMessages'),
      EXTRACTION_DEFAULTS.minNewUserMessages,
      1,
      50
    )
  }

  private maxLessonsPerRun(): number {
    return clampInt(
      settingsService.get('professor.extraction.maxLessonsPerRun'),
      EXTRACTION_DEFAULTS.maxLessonsPerRun,
      1,
      20
    )
  }

  /**
   * Resolve the extraction model. AX1 reuses the existing Ollama model config:
   * the `professor` feature override, then the default `ollama.model`. Returns
   * null when nothing is configured (→ skipped).
   */
  private resolveModel(): string | null {
    const models = settingsService.get('ollama.models') as Record<string, string> | undefined
    const feature = models?.professor?.trim()
    if (feature) return feature
    const base = (settingsService.get('ollama.model') as string | undefined)?.trim()
    return base || null
  }

  /**
   * The one-shot model call. Isolated so AX2 can replace it with the
   * configurable local|cli backend selector without touching the pipeline.
   */
  private async callModel(messages: ExtractionModelMessage[], model: string): Promise<string> {
    return ollamaService.chat(messages, model, {
      format: 'json',
      timeoutMs: EXTRACTION_DEFAULTS.requestTimeoutMs
    })
  }

  /**
   * Run the extraction pass for one conversation. Idempotent across runs via the
   * watermark: only messages newer than the last extracted `sortOrder` are fed
   * to the model, and the watermark advances on success so no turn is extracted
   * twice.
   */
  async extractForConversation(
    projectPath: string,
    conversationId: string
  ): Promise<ExtractionRunResult> {
    const watermarkFrom = getExtractionWatermark(projectPath, conversationId)
    const base: Omit<ExtractionRunResult, 'status'> = {
      recordedCount: 0,
      candidateCount: 0,
      watermarkFrom,
      watermarkTo: watermarkFrom
    }

    if (!this.isEnabled()) {
      return { status: 'skipped', reason: 'disabled', ...base }
    }
    if (this.inFlight.has(conversationId)) {
      return { status: 'skipped', reason: 'already-running', ...base }
    }
    this.inFlight.add(conversationId)
    try {
      const all = getMessagesByConversation(projectPath, conversationId)
      const fresh = all.filter((m) => m.sortOrder > watermarkFrom)
      if (fresh.length === 0) {
        return { status: 'skipped', reason: 'no-new-messages', ...base }
      }

      const maxSortOrder = fresh.reduce((max, m) => Math.max(max, m.sortOrder), watermarkFrom)
      const condensed = condenseTranscript(fresh)

      if (condensed.userMessageCount < this.minNewUserMessages()) {
        // Trivial tail — leave the watermark so these turns merge with later ones.
        return { status: 'skipped', reason: 'too-few-messages', ...base }
      }
      if (!condensed.hasAgentContent || !condensed.text) {
        return { status: 'skipped', reason: 'no-agent-content', ...base }
      }

      const model = this.resolveModel()
      if (!model) {
        return { status: 'skipped', reason: 'no-model', ...base }
      }

      const existingTitles = professorService
        .listLessons({ scope: 'all' })
        .map((lesson) => lesson.title)

      let raw: string
      try {
        raw = await this.callModel(buildExtractionMessages(condensed.text, existingTitles), model)
      } catch (err) {
        console.error('[professor] extraction model call failed:', err)
        // Do NOT advance the watermark — a transient failure should retry later.
        return { status: 'error', reason: 'model-error', ...base }
      }

      const candidates = parseExtractionResponse(raw, {
        existingTitles,
        maxLessons: this.maxLessonsPerRun()
      })

      let recordedCount = 0
      for (const candidate of candidates) {
        professorService.recordLesson({
          type: candidate.type,
          title: candidate.title,
          content: candidate.content,
          priority: candidate.priority,
          tags: candidate.tags,
          scope: candidate.scope,
          source: `auto-extract:${conversationId}`
        })
        recordedCount++
      }

      // Success (even with 0 lessons): advance so this range is never re-read.
      setExtractionWatermark(projectPath, conversationId, maxSortOrder)

      return {
        status: 'extracted',
        recordedCount,
        candidateCount: candidates.length,
        watermarkFrom,
        watermarkTo: maxSortOrder
      }
    } finally {
      this.inFlight.delete(conversationId)
    }
  }
}

/** Shared singleton. */
export const professorExtractionService = new ProfessorExtractionService()
