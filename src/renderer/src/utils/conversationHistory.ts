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
export function historyBeforeCurrentTurn<T extends { role: string }>(messages: readonly T[]): T[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages.slice(0, i)
  }
  return messages.slice()
}
