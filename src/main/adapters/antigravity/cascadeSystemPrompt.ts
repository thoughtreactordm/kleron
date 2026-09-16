/**
 * Kleron's behavioral contract for the Antigravity Cascade transport.
 *
 * [LIVE] Attach at `cascadeConfig.plannerConfig.promptSectionCustomizationConfig`
 * (field 41) on `SendUserCascadeMessage`. Do NOT attach under `customAgentSpec`:
 * that placement is rejected outright with HTTP 500 ("CustomAgentSpec is only
 * allowed to specify builtin_agent unless specified by or forwarded to an SDK
 * executable") and the turn never reaches the model. The field-41 placement is
 * accepted and demonstrably read — a canary token injected this way came back
 * in the model's reply.
 *
 * There is a second, on-disk `GEMINI.md`-file injection route (Cascade's
 * directory-based rules walk) that was researched but never confirmed live —
 * deliberately not ported here. This is the one proven route.
 *
 * Pure request-shape builder; calls no RPC and does not depend on the client.
 */

export interface CascadePromptSection {
  title: string
  content: string
}

export interface AppendPromptSectionsConfig {
  appendPromptSections: CascadePromptSection[]
}

export function buildAppendPromptSectionsConfig(promptText: string): AppendPromptSectionsConfig {
  return { appendPromptSections: [{ title: 'Kleron', content: promptText }] }
}
