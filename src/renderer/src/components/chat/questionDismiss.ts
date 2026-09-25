export const DISMISS_QUESTION_MESSAGE =
  'The user dismissed this question without answering. Do not re-ask it; continue with your best judgement or wait for their next message.'

export const DISMISS_RESUME_TEXT =
  'I dismissed your question without answering. Do not re-ask it; continue with your best judgement or wait for my next message.'

export type DismissPlan =
  | { kind: 'deny'; message: string }
  | {
      kind: 'answer'
      answers: Record<string, string>
      annotations: Record<string, { notes: string }>
    }

/**
 * Decide what dismissing a question card does. If the user typed any note, the
 * notes are sent as free-text answers (questions without a note get
 * "(skipped)"). Otherwise the question is declined with DISMISS_QUESTION_MESSAGE.
 */
export function planQuestionDismiss(
  questions: { question: string }[],
  notes: Record<number, string | undefined>
): DismissPlan {
  const trimmedNotes: Record<number, string> = {}
  let hasAnyNote = false

  questions.forEach((_, i) => {
    const trimmed = notes[i]?.trim()
    if (trimmed) {
      trimmedNotes[i] = trimmed
      hasAnyNote = true
    }
  })

  if (!hasAnyNote) {
    return { kind: 'deny', message: DISMISS_QUESTION_MESSAGE }
  }

  const answers: Record<string, string> = {}
  const annotations: Record<string, { notes: string }> = {}

  questions.forEach((q, i) => {
    const trimmedNote = trimmedNotes[i]
    if (trimmedNote) {
      answers[q.question] = trimmedNote
      annotations[q.question] = { notes: trimmedNote }
    } else {
      answers[q.question] = '(skipped)'
    }
  })

  return {
    kind: 'answer',
    answers,
    annotations
  }
}
