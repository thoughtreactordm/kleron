/**
 * Return the conversation turns that PRECEDE the current send — i.e. everything
 * before the trailing user message.
 *
 * A chat send appends the current user message (and, on the stream path, an
 * empty agent placeholder) to the conversation BEFORE the prompt is built. If
 * that current message is then fed to the history-injection builders
 * (`buildContextEnrichedPrompt` / `buildMultiTurnPrompt`), a brand-new or
 * freshly-cleared conversation gets handed its OWN first message wrapped as
 * `<conversation_history>` with a "previous session that was interrupted"
 * framing — so the agent insists it has prior context even though there is
 * none. Dropping from the last user message onward removes the current turn
 * (and any trailing placeholder), leaving only genuine prior history.
 *
 * When there is no user message at all (never happens for a real chat send),
 * the input is returned unchanged.
 */
/** Bubble text Kleron writes when a finished turn captured no text or parts. */
export const NO_OUTPUT_PLACEHOLDER = 'Agent completed with no text output.'
/** Bubble text Kleron writes when a finished turn captured only tool calls. */
export const TOOL_CALLS_ONLY_PLACEHOLDER = 'Agent completed (tool calls only — no text response).'

/**
 * An agent message's content as it should be replayed to a model inside
 * `<conversation_history>`. The placeholders above are Kleron's words, not the
 * agent's. Replayed verbatim, they make the model believe it said nothing when
 * the reply was really lost by the client, so they are marked as such instead.
 */
export function agentContentForHistory(content: string): string {
  if (content === NO_OUTPUT_PLACEHOLDER) {
    return '[output lost by client: Kleron did not capture this reply]'
  }
  if (content === TOOL_CALLS_ONLY_PLACEHOLDER) return '[tool calls only, no text reply]'
  return content
}

export function historyBeforeCurrentTurn<T extends { role: string }>(messages: readonly T[]): T[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages.slice(0, i)
  }
  return messages.slice()
}
