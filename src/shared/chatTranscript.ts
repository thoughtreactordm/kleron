// Token estimates and transcript formatting shared by every summarizer that
// folds a conversation: Familiar thread compaction (R25) and HTTP/Ollama chat
// checkpoints (spec-chat-compaction CC5).

/** Characters per token for the rough estimate (no tokenizer on hand). */
export const CHARS_PER_TOKEN = 4

/** A rough token count: about four characters a token, or `charsPerToken` when calibrated. */
export function estimateTokens(text: string, charsPerToken = CHARS_PER_TOKEN): number {
  return Math.ceil(text.length / charsPerToken)
}

/** Clip one message's text for a transcript, marking the cut. */
export function clipTranscriptText(text: string, maxChars: number): string {
  const t = text.trim()
  return t.length > maxChars ? `${t.slice(0, maxChars)}…` : t
}

/**
 * Messages as a summarizer reads them: `Speaker: text` blocks, each clipped to
 * `maxChars`. `speaker` names a message's author, or null to leave it out.
 * Empty messages are skipped.
 */
export function formatTranscript<T extends { content: string }>(
  messages: readonly T[],
  opts: { speaker: (m: T) => string | null; maxChars: number }
): string {
  const blocks: string[] = []
  for (const m of messages) {
    if (!m.content.trim()) continue
    const who = opts.speaker(m)
    if (who === null) continue
    blocks.push(`${who}: ${clipTranscriptText(m.content, opts.maxChars)}`)
  }
  return blocks.join('\n\n')
}

/** Bubble text Kleron writes when a finished turn captured no text or parts. */
export const NO_OUTPUT_PLACEHOLDER = 'Agent completed with no text output.'
/** Bubble text Kleron writes when a finished turn captured only tool calls. */
export const TOOL_CALLS_ONLY_PLACEHOLDER = 'Agent completed (tool calls only — no text response).'

/**
 * Normalize Kleron's synthetic empty-turn placeholders before replaying an
 * assistant turn to another model, so the model does not mistake Kleron's
 * fallback copy for its own words.
 */
export function agentContentForHistory(content: string): string {
  if (content === NO_OUTPUT_PLACEHOLDER) {
    return '[output lost by client: Kleron did not capture this reply]'
  }
  if (content === TOOL_CALLS_ONLY_PLACEHOLDER) return '[tool calls only, no text reply]'
  return content
}
