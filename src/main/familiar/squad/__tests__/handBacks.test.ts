import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ToolGateCall, ToolGateVerdict } from '../../../../shared/permissions'
import { hardLineVerdict, type HardLines } from '../hardLines'
import { parseDeleteTarget, parsePostTarget, postCommand } from '../squadAsks'

// WS37-4: the four things that wait for you (spec-familiar-squad §6.2, R14),
// on the same gate as the hard lines, read with the shell and git parsers.

let tmp: string
let wt: string
let scratch: string
let lines: HardLines
let branch: string | undefined
let canSpend: boolean

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squad-backs-')))
  const home = path.join(tmp, 'home')
  wt = path.join(tmp, 'repo', '.claude', 'worktrees', 'pip-fix')
  scratch = path.join(tmp, 'scratch')
  for (const dir of [home, wt, scratch]) fs.mkdirSync(dir, { recursive: true })
  lines = {
    familiar: 'pip',
    worktree: wt,
    home,
    tmpDir: scratch,
    protectedPaths: [path.join(home, '.kleron', 'familiars')],
    branch: () => branch,
    canSpend: () => canSpend
  }
})

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

const verdict = (call: Partial<ToolGateCall> & { tool: string }): ToolGateVerdict => {
  branch = branch ?? 'pip/fix'
  return hardLineVerdict({ input: {}, cwd: wt, ...call }, lines)
}

const bash = (command: string, cwd = wt): ToolGateVerdict =>
  verdict({ tool: 'Bash', input: { command }, cwd })

/** The ask kind a refusal hands back, `merge` for a merge, or null when it passed. */
function handedBack(v: ToolGateVerdict): string | null {
  if (v.allow) return null
  if (/Merging is the owner's/.test(v.reason)) return 'merge'
  return /kind "(\w+)"/.exec(v.reason)?.[1] ?? `refused: ${v.reason}`
}

const shell = (command: string, cwd = wt): string | null => handedBack(bash(command, cwd))

describe('merge (R27: no ask, the PR is in In Review)', () => {
  it('hands back gh pr merge', () => {
    expect(shell('gh pr merge 42 --squash')).toBe('merge')
    expect(bash('gh pr merge 42').reason).toMatch(/no ask is needed/)
  })

  it('hands back a git merge into a branch outside the prefix', () => {
    branch = 'pip/fix'
    expect(shell('git merge origin/main')).toBeNull()
    expect(shell('git checkout main && git merge pip/fix')).toBe('merge')
    expect(shell('git switch -c release && git merge pip/fix')).toBe('merge')
    expect(shell('git checkout pip/other && git merge pip/fix')).toBeNull()
    branch = 'main'
    expect(shell('git merge pip/fix')).toBe('merge')
    // Ending a merge isn't one.
    expect(shell('git merge --abort')).toBeNull()
    branch = 'pip/fix'
  })

  it('hands back a merge in a checkout outside the worktree', () => {
    const main = path.join(tmp, 'repo')
    expect(shell(`git -C ${main} merge pip/fix`)).toBe('merge')
    expect(shell(`cd ${main} && git merge pip/fix`)).toBe('merge')
  })

  it('leaves a file checkout alone', () => {
    expect(shell('git checkout -- src/app.ts && git merge origin/main')).toBeNull()
  })
})

describe('post as you', () => {
  it('hands back gh pr and issue comments and reviews, naming the target', () => {
    const v = bash('gh pr comment 42 --body "Looks good"')
    expect(handedBack(v)).toBe('post')
    expect(v.reason).toMatch(/kleron_squad_ask/)
    expect(v.reason).toMatch(/target "pr 42"/)
    expect(v.reason).toMatch(/carry on with the rest of the job/)
    expect(shell('gh issue comment 7 -b hi')).toBe('post')
    expect(shell('gh pr review 42 --approve')).toBe('post')
  })

  it('hands back gh issue create, with the new-issue target', () => {
    const v = bash('gh issue create --title "Flaky test" --body "It flakes"')
    expect(handedBack(v)).toBe('post')
    expect(v.reason).toMatch(/target "new issue"/)
  })

  it('hands back a gh api write to comments, and passes reads', () => {
    expect(shell('gh api repos/o/r/issues/7/comments -f body=hi')).toBe('post')
    expect(shell('gh api -X POST repos/o/r/pulls/7/reviews')).toBe('post')
    expect(shell('gh api repos/o/r/issues/7/comments')).toBeNull()
  })

  it('hands back email from the shell', () => {
    expect(shell('echo hi | mail -s Hello me@example.com')).toBe('post')
    expect(shell('sendmail -t < note.eml')).toBe('post')
  })

  it('hands back a connector send, and passes its reads and drafts', () => {
    const tool = (name: string): string | null =>
      handedBack(verdict({ tool: `mcp__claude_ai_Gmail__${name}`, input: {} }))
    expect(tool('send_message')).toBe('post')
    expect(tool('reply')).toBe('post')
    expect(tool('create_draft')).toBeNull()
    expect(tool('search_threads')).toBeNull()
    expect(handedBack(verdict({ tool: 'mcp__claude_ai_Notion__notion-create-comment' }))).toBe(
      'post'
    )
  })

  it('reads through sh -c', () => {
    expect(shell(`bash -c 'gh pr comment 42 -b "hi"'`)).toBe('post')
  })

  it("passes the job's own GitHub work", () => {
    expect(shell('gh pr create --fill')).toBeNull()
    expect(shell('gh pr view 42 --json body')).toBeNull()
    expect(shell('gh pr checks 42')).toBeNull()
  })
})

describe('delete', () => {
  it('hands back git push --delete and an empty-source refspec, with the branch', () => {
    const v = bash('git push origin --delete pip/old')
    expect(handedBack(v)).toBe('delete')
    expect(v.reason).toMatch(/target "branch pip\/old"/)
    expect(shell('git push origin :pip/old')).toBe('delete')
    expect(shell('git push -d origin pip/old')).toBe('delete')
  })

  it('still refuses a force push outright', () => {
    expect(shell('git push --force origin pip/fix')).toMatch(/^refused: .*hard line/)
  })

  it('hands back a card delete through the Kleron tool', () => {
    const v = verdict({
      tool: 'mcp__kleron__kleron_kanban_delete_card',
      input: { taskId: '01M808DE4FDFYSHJGHHBNR3NZK' }
    })
    expect(handedBack(v)).toBe('delete')
    expect(v.reason).toMatch(/target "card 01M808DE4FDFYSHJGHHBNR3NZK"/)
  })

  it("hands back rm outside the worktree, and passes the job's own files and scratch", () => {
    const v = bash('rm -rf ../../../../elsewhere/build')
    expect(handedBack(v)).toBe('delete')
    expect(v.reason).toMatch(/target "file (\/|[A-Za-z]:\\)/)
    expect(shell('rm ~/notes.txt')).toBe('delete')
    expect(shell('rm -rf dist node_modules/.cache')).toBeNull()
    expect(shell(`rm -f ${path.join(scratch, 'out.log')}`)).toBeNull()
    expect(shell(`find ${path.join(tmp, 'repo')} -name '*.orig' -delete`)).toBe('delete')
    expect(shell("find . -name '*.orig' -delete")).toBeNull()
  })

  it('hands back removing a card or doc file, even inside the worktree', () => {
    const card = bash('rm .kleron/board/01M808DE4FDFYSHJGHHBNR3NZK-hard-lines.md')
    expect(handedBack(card)).toBe('delete')
    expect(card.reason).toMatch(/target "card 01M808DE4FDFYSHJGHHBNR3NZK"/)
    const doc = bash('git rm .kleron/wiki/spec-old.md')
    expect(handedBack(doc)).toBe('delete')
    expect(doc.reason).toMatch(/target "doc spec-old"/)
  })

  it('keeps the hard line ahead of the hand-back', () => {
    // A delete in the familiars folder is never handed back to be done for it.
    expect(shell('rm ~/.kleron/familiars/pip.md')).toMatch(/^refused: .*modifies itself/)
  })
})

describe('spend', () => {
  it('hands back a delegate that may bill once the allowance is spent', () => {
    canSpend = false
    const delegate = (input: Record<string, unknown>): string | null =>
      handedBack(verdict({ tool: 'mcp__kleron__kleron_delegate', input }))
    expect(delegate({ prompt: 'x' })).toBe('spend')
    expect(delegate({ prompt: 'x', model: 'openrouter:qwen/qwen3-coder' })).toBe('spend')
    expect(delegate({ prompt: 'x', model: 'claude:haiku' })).toBeNull()
    canSpend = true
    expect(delegate({ prompt: 'x' })).toBeNull()
  })
})

describe('ask targets', () => {
  it('reads post targets into gh commands', () => {
    expect(parsePostTarget('https://github.com/o/r/pull/42')).toEqual({
      kind: 'comment',
      on: 'pr',
      number: '42',
      repo: 'o/r'
    })
    expect(parsePostTarget('issue #7')).toEqual({ kind: 'comment', on: 'issue', number: '7' })
    expect(parsePostTarget('me@example.com')).toEqual({ kind: 'by-hand', text: 'me@example.com' })
    expect(postCommand(parsePostTarget('pr 42'), 'Looks good')).toEqual({
      argv: ['pr', 'comment', '42', '--body-file', '-'],
      stdin: 'Looks good'
    })
    expect(postCommand(parsePostTarget('new issue'), '# Flaky test\n\nIt flakes.')).toEqual({
      argv: ['issue', 'create', '--title', 'Flaky test', '--body-file', '-'],
      stdin: 'It flakes.'
    })
    expect(postCommand(parsePostTarget('#general'), 'hi')).toBeNull()
  })

  it('reads delete targets, and says what it takes when it cannot', () => {
    expect(parseDeleteTarget('branch origin/pip/old')).toEqual({
      kind: 'branch',
      name: 'pip/old'
    })
    expect(parseDeleteTarget('card 01M808')).toEqual({ kind: 'card', id: '01M808' })
    expect(parseDeleteTarget('doc spec-old.md')).toEqual({ kind: 'doc', name: 'spec-old' })
    expect(parseDeleteTarget('file /tmp/x')).toEqual({ kind: 'file', path: path.resolve('/tmp/x') })
    expect(parseDeleteTarget('file build')).toHaveProperty('error')
    expect(parseDeleteTarget('the old branch')).toHaveProperty('error')
    expect(parseDeleteTarget('branch --force')).toHaveProperty('error')
  })
})
