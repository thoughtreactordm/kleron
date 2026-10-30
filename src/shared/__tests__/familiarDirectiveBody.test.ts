import { describe, expect, it } from 'vitest'
import { composeDirectiveBody, parseDirectiveBody } from '../familiar/directiveBody'

describe('directive brief (spec-familiar §7)', () => {
  it('round-trips goals, exclusions and acceptance criteria', () => {
    const brief = {
      goals: 'label:familiar in To Do\n- smallest first',
      exclusions: 'src/main/familiar/policy/',
      acceptance: 'Lint and typecheck pass'
    }
    const body = composeDirectiveBody(brief)
    expect(body).toBe(
      '## Goals\n\nlabel:familiar in To Do\n- smallest first\n\n' +
        '## Exclusions\n\nsrc/main/familiar/policy/\n\n' +
        '## Acceptance criteria\n\nLint and typecheck pass'
    )
    expect(parseDirectiveBody(body)).toEqual(brief)
  })

  it('skips empty sections', () => {
    expect(composeDirectiveBody({ goals: '', exclusions: ' docs/ ', acceptance: '' })).toBe(
      '## Exclusions\n\ndocs/'
    )
  })

  it('reads a body written some other way as goals, keeping its own headings', () => {
    expect(parseDirectiveBody('# Goals\n- keep CI green\n## Notes\nweekdays')).toEqual({
      goals: '# Goals\n- keep CI green\n## Notes\nweekdays',
      exclusions: '',
      acceptance: ''
    })
  })
})
