import { describe, expect, it } from 'vitest'
import { resumeFlags } from '../claudeStreamFlags'

describe('resumeFlags', () => {
  it('cuts a fork off, and names the turn that goes only when it is known', () => {
    const cut = { sessionId: 's1', entryId: 'e1' }
    expect(resumeFlags('s1', true, { ...cut, dropsMessageId: 'm1' })).toEqual([
      '--resume',
      's1',
      '--fork-session',
      '--resume-session-at',
      'e1',
      '--resume-drops-turn',
      'm1',
      '--system-prompt-snapshot',
      'off'
    ])
    expect(resumeFlags('s1', true, cut)).not.toContain('--resume-drops-turn')
    expect(resumeFlags('s1')).not.toContain('--resume-session-at')
  })
})
