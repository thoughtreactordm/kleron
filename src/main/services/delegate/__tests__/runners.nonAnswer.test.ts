import { describe, expect, it } from 'vitest'
import { nonAnswerKind, requireAnswer } from '../runners'

// WS2-24: replies the HTTP delegate runner must not report as a successful answer.

describe('nonAnswerKind', () => {
  it.each([
    ['I’m sorry, but I can’t access that file.', 'a refusal'],
    ['Sorry, I cannot read files outside the project.', 'a refusal'],
    ["I don't have access to the repository.", 'a refusal'],
    ['Sure! Let me know what you’d like to check.', 'a question back to the caller'],
    ['Could you provide the file path?', 'a question back to the caller'],
    ['We need KraDelegateParams type. Let’s grep.', 'an announced step it never took'],
    ['Let me check the file first.', 'an announced step it never took'],
    ['Let me check src/foo.ts.', 'an announced step it never took']
  ])('rejects %j as %s', (reply, kind) => {
    expect(nonAnswerKind(reply)).toBe(kind)
  })

  it.each([
    'DONE',
    'The function returns 42.',
    'The cap is 10 iterations. Let me know if you need more detail.',
    "I can't find any caller of this function, so it is unused.",
    "I can't see any issue in this function.",
    'No changes were needed: the file already matches.',
    // A real answer that mentions what cannot be done, or offers a follow-up.
    "I'm afraid there's a bug: parse() can't handle empty input.",
    "Yes: line 42 reads past the end. I'll fix it if you'd like.",
    'The parser is fine. We need to update the callers too.',
    // A reply that quotes text is about that text.
    'The form shows "Please provide a valid email" when the field is empty.',
    'Suggested reply: "Could you please provide your order number?"'
  ])('accepts %j', (reply) => {
    expect(nonAnswerKind(reply)).toBeUndefined()
  })

  it('leaves a long reply alone, whatever it opens with', () => {
    const long = 'I’m sorry, but I can’t access that file. ' + 'x'.repeat(400)
    expect(nonAnswerKind(long)).toBeUndefined()
  })
})

describe('requireAnswer', () => {
  const run = { success: true, model: 'm', durationMs: 1 }

  // The one-shot and Antigravity runners drive full agents: a short reply from
  // them is usually a real answer, so only an empty one fails.
  it('does not judge the wording of a reply', () => {
    const refusal = { ...run, text: 'I’m sorry, but I can’t access that file.' }
    expect(requireAnswer(refusal)).toBe(refusal)
  })

  it('still fails an empty reply', () => {
    expect(requireAnswer({ ...run, text: '  ' })).toMatchObject({
      success: false,
      error: 'Delegate returned an empty answer.'
    })
  })
})
