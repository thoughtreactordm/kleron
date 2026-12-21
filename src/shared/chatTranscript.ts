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
