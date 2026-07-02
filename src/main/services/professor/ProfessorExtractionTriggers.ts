// ---------------------------------------------------------------------------
// ProfessorExtractionTriggers (WS5-8 / AX3) — when extraction runs.
// ---------------------------------------------------------------------------
// Fires the deterministic extraction pass at two moments:
//   - session close     → `noteClosed`  runs extraction immediately.
//   - conversation idle  → `noteActivity` (re)arms a per-conversation debounce;
//     when it elapses, extraction runs WITHOUT touching the session, so a
//     long-lived persistent stream still gets processed mid-life.
//
// Both paths funnel into professorExtractionService.extractForConversation,
// whose watermark makes every message extracted at most once regardless of how
// many triggers fire. This coordinator owns only the timers; the service owns
// the enabled gate, the min-messages floor, and idempotency.
//
// The idle timer is intentionally separate from each transport's reaper idle
// timer (which KILLS the session): extraction must be able to run mid-life
// without ending the session. It is reset from the same activity signal, though
// — the transports call `noteActivity` next to their own reaper reset.
// ---------------------------------------------------------------------------

import { getCurrentProjectPath } from '../projectState'
import { settingsService } from '../SettingsService'
import { professorExtractionService } from './ProfessorExtractionService'

class ProfessorExtractionTriggers {
  private readonly idleTimers = new Map<string, NodeJS.Timeout>()

  /** Idle debounce window in ms, from settings (clamped to the metadata bounds). */
  private idleDelayMs(): number {
    const raw = settingsService.get('professor.extraction.idleDebounceMinutes')
    const minutes =
      typeof raw === 'number' && Number.isFinite(raw)
        ? Math.max(1, Math.min(120, Math.round(raw)))
        : 10
    return minutes * 60_000
  }

  /** Reset the idle-extraction debounce for an active conversation. */
  noteActivity(conversationId: string): void {
    if (!professorExtractionService.isEnabled()) return
    this.clear(conversationId)
    const timer = setTimeout(() => {
      this.idleTimers.delete(conversationId)
      void this.run(conversationId)
    }, this.idleDelayMs())
    timer.unref?.()
    this.idleTimers.set(conversationId, timer)
  }

  /** A session closed — cancel its idle timer and extract now. */
  noteClosed(conversationId: string): void {
    this.clear(conversationId)
    if (!professorExtractionService.isEnabled()) return
    void this.run(conversationId)
  }

  private clear(conversationId: string): void {
    const timer = this.idleTimers.get(conversationId)
    if (timer) {
      clearTimeout(timer)
      this.idleTimers.delete(conversationId)
    }
  }

  private async run(conversationId: string): Promise<void> {
    const projectPath = getCurrentProjectPath()
    if (!projectPath) return
    try {
      await professorExtractionService.extractForConversation(projectPath, conversationId)
    } catch (err) {
      console.error('[professor] trigger extraction failed:', err)
    }
  }
}

/** Shared singleton; the transports call into this. */
export const professorExtractionTriggers = new ProfessorExtractionTriggers()
