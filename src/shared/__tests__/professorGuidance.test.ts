import { describe, expect, it } from 'vitest'
import {
  formatGuidanceRuleLine,
  formatProfessorGuidancePrompt,
  lessonToGuidanceRule,
  type ProfessorLesson
} from '../professor'

function correction(overrides: Partial<ProfessorLesson> = {}): ProfessorLesson {
  return {
    id: 'lesson-1',
    projectId: null,
    type: 'correction',
    title: 'Prefer rg',
    content: 'Use ripgrep before slower recursive grep.',
    source: 'user',
    priority: 'medium',
    tags: [],
    srsEasiness: 2.5,
    srsInterval: 0,
    srsNextReview: null,
    approvalStatus: 'approved',
    createdAt: 10,
    updatedAt: 20,
    ...overrides
  }
}

describe('Professor guidance formatting', () => {
  it('normalizes a correction lesson into a durable guidance rule', () => {
    const rule = lessonToGuidanceRule(
      correction({
        title: '  Prefer rg  ',
        content: 'Use ripgrep\nbefore slower recursive grep.'
      }),
      'claude_md',
      100
    )

    expect(rule).toMatchObject({
      lessonId: 'lesson-1',
      title: 'Prefer rg',
      content: 'Use ripgrep before slower recursive grep.',
      target: 'claude_md',
      createdAt: 100,
      updatedAt: 100
    })
    expect(formatGuidanceRuleLine(rule)).toBe(
      'Prefer rg: Use ripgrep before slower recursive grep.'
    )
  })

  it('renders approved guidance as a stable agent prompt block', () => {
    const first = lessonToGuidanceRule(
      correction({ id: 'lesson-a', updatedAt: 30 }),
      'claude_md',
      30
    )
    const second = lessonToGuidanceRule(
      correction({ id: 'lesson-b', title: 'Ask first', content: '', updatedAt: 10 }),
      'settings_key',
      10
    )

    expect(
      formatProfessorGuidancePrompt({
        [first.lessonId]: first,
        [second.lessonId]: second
      })
    ).toBe(
      [
        '<professor_guidance>',
        'Approved user corrections. Follow these rules unless the current user explicitly overrides them.',
        '- [lesson-b] Ask first',
        '- [lesson-a] Prefer rg: Use ripgrep before slower recursive grep.',
        '</professor_guidance>'
      ].join('\n')
    )
  })
})
