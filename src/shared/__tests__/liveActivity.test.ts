import { describe, expect, it } from 'vitest'
import { describeLiveToolActivity } from '../familiar/liveActivity'

describe('describeLiveToolActivity', () => {
  it('describes git commit with subject when present', () => {
    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'bash',
        toolInput: { command: 'git commit -m "feat(squad): add resize handles"' }
      })
    ).toEqual({
      icon: 'i-lucide-git-commit-horizontal',
      text: 'Committing “feat(squad): add resize handles” to git now…'
    })
  })

  it('describes git push, PR creation, tests, and checks', () => {
    expect(
      describeLiveToolActivity({
        type: 'agent:shell-cmd',
        message: 'git push -u origin ws43/popover-resize'
      })?.text
    ).toBe('Now pushing the branch…')

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'run_command',
        toolInput: { CommandLine: 'npx vitest run foo.test.ts' }
      })?.text
    ).toBe('Running tests now…')

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'mcp_kleron_kleron_run_checks'
      })?.text
    ).toBe('Running project checks and tests…')
  })

  it('describes file edits, reads, searches, and memory writes', () => {
    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'edit_file',
        toolInput: { Path: '/repo/src/components/FamiliarThreadPopover.vue' }
      })?.text
    ).toBe("I'm editing FamiliarThreadPopover.vue…")

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'grep',
        toolInput: { pattern: 'usePopoverResize' }
      })?.text
    ).toBe('Searching for “usePopoverResize”…')

    expect(
      describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: 'kleron_squad_remember'
      })?.text
    ).toBe('Saving a note to memory…')
  })

  it('returns null for non-tool events without toolName', () => {
    expect(describeLiveToolActivity({ type: 'agent:thinking' })).toBeNull()
  })
})
