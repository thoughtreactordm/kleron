import { describe, it, expect } from 'vitest'
import { planQuestionDismiss, DISMISS_QUESTION_MESSAGE } from '../questionDismiss'

describe('planQuestionDismiss', () => {
  it('returns deny with DISMISS_QUESTION_MESSAGE when there are no notes', () => {
    const questions = [{ question: 'What is your stack?' }]
    const notes: Record<number, string | undefined> = {}
    const plan = planQuestionDismiss(questions, notes)

    expect(plan).toEqual({
      kind: 'deny',
      message: DISMISS_QUESTION_MESSAGE
    })
  })

  it('returns deny when notes are whitespace-only', () => {
    const questions = [{ question: 'What is your stack?' }, { question: 'Pick styling framework' }]
    const notes: Record<number, string | undefined> = {
      0: '   ',
      1: '\n\t  '
    }
    const plan = planQuestionDismiss(questions, notes)

    expect(plan).toEqual({
      kind: 'deny',
      message: DISMISS_QUESTION_MESSAGE
    })
  })

  it('returns answer when one of two questions has a note', () => {
    const questions = [{ question: 'What is your stack?' }, { question: 'Pick styling framework' }]
    const notes: Record<number, string | undefined> = {
      0: ' Vue 3 ',
      1: '   '
    }
    const plan = planQuestionDismiss(questions, notes)

    expect(plan).toEqual({
      kind: 'answer',
      answers: {
        'What is your stack?': 'Vue 3',
        'Pick styling framework': '(skipped)'
      },
      annotations: {
        'What is your stack?': { notes: 'Vue 3' }
      }
    })
  })

  it('returns answer with all notes present when every question has a note', () => {
    const questions = [{ question: 'What is your stack?' }, { question: 'Pick styling framework' }]
    const notes: Record<number, string | undefined> = {
      0: ' Vue 3 ',
      1: ' Tailwind CSS '
    }
    const plan = planQuestionDismiss(questions, notes)

    expect(plan).toEqual({
      kind: 'answer',
      answers: {
        'What is your stack?': 'Vue 3',
        'Pick styling framework': 'Tailwind CSS'
      },
      annotations: {
        'What is your stack?': { notes: 'Vue 3' },
        'Pick styling framework': { notes: 'Tailwind CSS' }
      }
    })
  })
})
