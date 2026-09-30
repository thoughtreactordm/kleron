import { describe, expect, it } from 'vitest'
import { classifyGitFailure } from '../gitHealth'

// The message simple-git surfaces for a repo owned by another Windows user.
const DUBIOUS = `fatal: detected dubious ownership in repository at 'C:/Projects/other-repo'
'C:/Projects/other-repo' is owned by:
        BUILTIN/Administrators (S-1-5-32-544)
but the current user is:
        HOST/steph (S-1-5-21-1)
To add an exception for this directory, call:

        git config --global --add safe.directory 'C:/Projects/other-repo'
`

describe('classifyGitFailure', () => {
  it('classifies dubious ownership and keeps the fix git printed', () => {
    expect(classifyGitFailure(DUBIOUS)).toEqual({
      kind: 'unsafe-repository',
      message: "fatal: detected dubious ownership in repository at 'C:/Projects/other-repo'",
      fixCommand: "git config --global --add safe.directory 'C:/Projects/other-repo'"
    })
  })

  it('classifies a folder that is not a repo', () => {
    const failure = classifyGitFailure(
      'fatal: not a git repository (or any of the parent directories): .git'
    )
    expect(failure.kind).toBe('not-a-repo')
  })

  it("keeps git's own fatal line for anything else", () => {
    const failure = classifyGitFailure('warning: something\nfatal: bad object HEAD\nmore detail')
    expect(failure).toEqual({ kind: 'unknown', message: 'fatal: bad object HEAD' })
  })
})
