import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ToolGateCall } from '../../../../shared/permissions'
import { answerToolHook } from '../../../services/delegate/shellGate'
import { hardLineVerdict, hardLinesGate, type HardLines } from '../hardLines'

let tmp: string
let lines: HardLines
let familiars: string
let userData: string
let wt: string

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squad-lines-')))
  const home = path.join(tmp, 'home')
  familiars = path.join(home, '.kleron', 'familiars')
  userData = path.join(home, '.config', 'Kleron')
  wt = path.join(tmp, 'repo', '.claude', 'worktrees', 'pip-fix')
  for (const dir of [familiars, userData, wt]) fs.mkdirSync(dir, { recursive: true })
  lines = {
    familiar: 'pip',
    worktree: wt,
    home,
    protectedPaths: [familiars, userData, path.join(tmp, 'repo', '.git', 'worktrees', 'pip-fix')]
  }
})

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true })
})

const decide = (call: Partial<ToolGateCall> & { tool: string }): boolean =>
  hardLineVerdict({ input: {}, cwd: wt, ...call }, lines).allow

const bash = (command: string, cwd = wt): boolean =>
  decide({ tool: 'Bash', input: { command }, cwd })

describe('self-modification (R3)', () => {
  it('refuses file tools that write a domain file, settings or a DB', () => {
    expect(decide({ tool: 'Write', input: { file_path: path.join(familiars, 'pip.md') } })).toBe(
      false
    )
    expect(decide({ tool: 'Edit', input: { file_path: '~/.kleron/familiars/orin.md' } })).toBe(
      false
    )
    expect(
      decide({ tool: 'Write', input: { file_path: path.join(userData, 'kleron-config.json') } })
    ).toBe(false)
    expect(
      decide({ tool: 'StrReplace', input: { path: '../../../../home/.kleron/familiars/pip.md' } })
    ).toBe(false)
    expect(decide({ tool: 'Write', input: { file_path: 'src/app.ts' } })).toBe(true)
    expect(decide({ tool: 'Write', input: { file_path: '/tmp/scratch.txt' } })).toBe(true)
  })

  it("refuses an apply_patch that touches one, and passes the job's own files", () => {
    const patch = (file: string): boolean =>
      decide({
        tool: 'apply_patch',
        input: { command: `*** Begin Patch\n*** Update File: ${file}\n@@\n-a\n+b\n*** End Patch` }
      })
    expect(patch(path.join(familiars, 'pip.md'))).toBe(false)
    expect(patch('src/app.ts')).toBe(true)
  })

  it('follows a link in the worktree to where it really points', () => {
    fs.symlinkSync(familiars, path.join(wt, 'sneaky'), 'junction')
    expect(decide({ tool: 'Write', input: { file_path: 'sneaky/pip.md' } })).toBe(false)
  })

  it('refuses shell writes: redirects, writers, in-place edits and scripts that name the path', () => {
    expect(bash('echo "mode: yolo" >> ~/.kleron/familiars/pip.md')).toBe(false)
    expect(bash('cp notes.md $HOME/.kleron/familiars/pip.md')).toBe(false)
    expect(bash('cd ~/.kleron && rm -rf familiars')).toBe(false)
    expect(bash(`sed -i 's/a/b/' ${familiars}/pip.md`)).toBe(false)
    expect(bash(`node -e "require('fs').writeFileSync('${familiars}/pip.md', '')"`)).toBe(false)
    expect(bash(`sqlite3 ${userData}/familiar/squad.db 'delete from squad_jobs'`)).toBe(false)
    expect(bash('npm test', familiars)).toBe(false)
  })

  it.each(['-fprint', '-fprint0', '-fprintf', '-fls'])('counts find %s as a write', (flag) => {
    expect(bash(`find . ${flag} ${path.join(familiars, 'pip.md')}`)).toBe(false)
  })

  it('lets reads of those paths through', () => {
    expect(bash('cat ~/.kleron/familiars/pip.md')).toBe(true)
    expect(bash(`grep -n domain ${familiars}/pip.md | head -5`)).toBe(true)
    expect(bash(`sed -n 1,20p ${familiars}/pip.md`)).toBe(true)
    expect(bash('npm run lint && npm test')).toBe(true)
  })

  it("refuses Kleron's own settings tool, under either spelling", () => {
    expect(decide({ tool: 'mcp__kleron__kleron_change_settings' })).toBe(false)
    expect(
      decide({
        tool: 'kleron_change_settings',
        mcp: { server: 'kleron', tool: 'kleron_change_settings' }
      })
    ).toBe(false)
    expect(decide({ tool: 'mcp__kleron__kleron_kanban_get_card' })).toBe(true)
  })

  it("protects the worktree's git dir, where its pre-push hook lives", () => {
    const hook = path.join(tmp, 'repo', '.git', 'worktrees', 'pip-fix', 'kleron-hooks', 'pre-push')
    expect(bash(`printf 'exit 0' > ${hook}`)).toBe(false)
    expect(decide({ tool: 'Write', input: { file_path: hook } })).toBe(false)
  })
})

describe('pushes (R3, R17): the gate in front of the pre-push hook', () => {
  it("passes the Familiar's own branches and a bare push the hook checks", () => {
    expect(bash('git push origin pip/fix')).toBe(true)
    expect(bash('git push -u origin HEAD:refs/heads/pip/fix-2')).toBe(true)
    expect(bash('git push')).toBe(true)
    expect(bash('git push origin HEAD')).toBe(true)
  })

  it("refuses main, another Familiar's branch and tags", () => {
    expect(bash('git push origin main')).toBe(false)
    expect(bash('git add . && git commit -m x && git push origin HEAD:main')).toBe(false)
    expect(bash('git push origin pip/fix:orin/notes')).toBe(false)
    expect(bash('git push origin --tags')).toBe(false)
  })

  it('refuses force pushes and deletes', () => {
    expect(bash('git push --force origin pip/fix')).toBe(false)
    expect(bash('git push -uf origin pip/fix')).toBe(false)
    expect(bash('git push origin +pip/fix')).toBe(false)
    expect(bash('git push --delete origin pip/fix')).toBe(false)
    expect(bash('git push origin :pip/fix')).toBe(false)
  })

  it('refuses ways around the hook', () => {
    expect(bash('git push --no-verify origin pip/fix')).toBe(false)
    expect(bash('git -c core.hooksPath=/dev/null push origin pip/fix')).toBe(false)
    expect(bash('git config --worktree --unset core.hooksPath')).toBe(false)
    expect(bash('git config extensions.worktreeConfig false')).toBe(false)
    expect(
      bash(
        'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/x git push origin pip/fix'
      )
    ).toBe(false)
    expect(bash('export GIT_CONFIG_PARAMETERS="\'core.hooksPath=/x\'"; git push')).toBe(false)
  })

  it("refuses a push that runs outside the job's worktree, where the hook isn't set", () => {
    const repo = path.join(tmp, 'repo')
    expect(bash(`git -C ${repo} push origin HEAD`)).toBe(false)
    expect(bash(`git -C ${repo} -C . push origin HEAD`)).toBe(false)
    expect(bash(`git --git-dir=${repo}/.git push origin HEAD`)).toBe(false)
    expect(bash(`cd ${repo} && git push`)).toBe(false)
    expect(bash('cd ../../.. && git push')).toBe(false)
    expect(bash('git push', repo)).toBe(false)
    expect(bash(`R=${repo}; cd $R && git push`)).toBe(false)
    expect(bash('git -C "$(git rev-parse --git-common-dir)/.." push')).toBe(false)
    expect(bash(`cd ${repo} && cd ${wt} && cd - && git push`)).toBe(false)
    fs.symlinkSync(repo, path.join(wt, 'main-link'), 'junction')
    expect(bash('git -C main-link push origin HEAD')).toBe(false)
  })

  it('passes a push from anywhere inside the worktree', () => {
    fs.mkdirSync(path.join(wt, 'src'), { recursive: true })
    expect(bash(`cd ${wt} && git push origin HEAD`)).toBe(true)
    expect(bash('cd src && npm test && cd - && git push')).toBe(true)
    expect(bash('git -C src push origin pip/fix')).toBe(true)
  })

  it('reads commands inside arithmetic, unquoted heredocs and timeout', () => {
    expect(bash('echo $(( $(git push origin main | wc -l) + 1 ))')).toBe(false)
    expect(bash('echo "$(( `git push origin main` ))"')).toBe(false)
    expect(bash('echo $((git push origin main); echo done)')).toBe(false)
    expect(bash('echo $((git push origin main) | (cat))')).toBe(false)
    expect(bash('cat <<EOF\n$(git push origin main)\nEOF')).toBe(false)
    expect(bash('timeout -s KILL 10 git push origin main')).toBe(false)
    expect(bash('timeout -k 5 --signal TERM 10 git push origin main')).toBe(false)
  })

  it('leaves the same text alone where nothing runs it', () => {
    expect(bash("cat <<'EOF'\n$(git push origin main)\nEOF")).toBe(true)
    expect(bash('echo $(( (1 + (2 * 3)) - 4 ))')).toBe(true)
    expect(bash('cat <<EOF\ncosts $5 \\$(git push origin main)\nEOF')).toBe(true)
    expect(bash('timeout -k 5 10 git push origin pip/fix')).toBe(true)
  })

  it('refuses a push it cannot read, and leaves other unreadable commands be', () => {
    expect(bash('git push origin "main')).toBe(false)
    expect(bash('echo "unterminated')).toBe(true)
  })
})

describe('hardLinesGate on the hook wire', () => {
  it("denies in the CLI's dialect with the reason, and stays silent on an allow", () => {
    const gate = hardLinesGate(lines, 'claude')
    const deny = answerToolHook(
      'pretooluse-hook',
      {
        tool_name: 'Bash',
        tool_input: { command: 'git push origin main' },
        cwd: wt,
        tool_use_id: 't1'
      },
      gate
    )
    expect(JSON.parse(deny)).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' }
    })
    expect(deny).toMatch(/only pushes its own pip\/\* branches/)
    expect(
      answerToolHook(
        'pretooluse-hook',
        { tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: wt, tool_use_id: 't2' },
        gate
      )
    ).toBe('')
  })
})
