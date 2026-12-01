import { describe, expect, it } from 'vitest'
import { classify } from '../classify'
import { parseShell } from '../shell'
import type { ActionClass, PolicyCall } from '../types'
import { narrowMcpTrust } from '../../../../shared/familiar/tiers'
import type { McpTrust } from '../../../../shared/familiar/tiers'

const MAIN = '/repo'
const WT = '/repo-worktrees/familiar'

function call(tool: string, input: unknown, extra: Partial<PolicyCall> = {}): PolicyCall {
  return {
    brand: 'claude',
    tool,
    input,
    cwd: WT,
    worktreeRoot: WT,
    mainRoot: MAIN,
    worktreeBranch: 'familiar/x',
    ...extra
  }
}

const bash = (command: string, extra: Partial<PolicyCall> = {}): PolicyCall =>
  call('Bash', { command, description: 'run it' }, extra)

function classes(c: PolicyCall): ActionClass[] {
  return classify(c).parts.map((p) => p.class)
}

describe('parseShell', () => {
  it.each([
    ['a && b || c; d | e & f', [['a'], ['b'], ['c'], ['d'], ['e'], ['f']]],
    ['echo "a && b"', [['echo', 'a && b']]],
    ["echo 'x; git push'", [['echo', 'x; git push']]],
    [
      'echo $(git push origin x)',
      [
        ['git', 'push', 'origin', 'x'],
        ['echo', '$(…)']
      ]
    ],
    [
      'echo `rm -rf /`',
      [
        ['rm', '-rf', '/'],
        ['echo', '$(…)']
      ]
    ],
    ['cat <<EOF > f\ngit push\nEOF\nls', [['cat'], ['ls']]],
    ['ls # && git push', [['ls']]],
    ['npm run lint 2>&1', [['npm', 'run', 'lint']]]
  ])('%s', (command, words) => {
    expect(parseShell(command).segments.map((s) => s.words)).toEqual(words)
  })

  it('records output redirections, not /dev/null or fd dups', () => {
    const [seg] = parseShell('echo hi > out.txt 2>/dev/null >&2').segments
    expect(seg.redirects).toEqual(['out.txt'])
  })

  it.each(['echo "unterminated', "echo 'nope", 'echo $(ls', 'echo >'])(
    'marks %s opaque',
    (command) => {
      expect(parseShell(command).opaque).toBeTruthy()
    }
  )
})

describe('classify — shell', () => {
  it.each<[string, ActionClass, Partial<PolicyCall>?]>([
    ['ls -la', 'read'],
    ['git log --oneline -5', 'read'],
    ['git diff HEAD~1', 'read'],
    ['git status && git branch --show-current', 'read'],
    ['gh pr view 42', 'read'],
    ['gh run list --limit 5', 'read'],
    ['gh api repos/o/r/pulls', 'read'],
    ['gh api repos/o/r/issues -f title=x', 'shell-other'],
    ['npm run lint', 'run-checks'],
    ['npx vitest run src/main', 'run-checks'],
    ['npm run lint', 'shell-other', { cwd: MAIN }],
    ['npm install left-pad', 'shell-other'],
    ['curl https://example.com', 'shell-other'],
    ['git add -A && git commit -m "wip"', 'worktree-write'],
    ['git commit -m wip', 'merge', { cwd: MAIN }],
    ['git -C /repo commit -m wip', 'merge'],
    ['git --work-tree=/elsewhere add .', 'merge'],
    ['git branch -D main', 'shell-other'],
    ['git config user.email a@b', 'shell-other'],
    ['git config user.email', 'read'],
    ['git remote set-url origin evil', 'shell-other'],
    ['echo hi > notes.txt', 'worktree-write'],
    ['echo hi > /repo/notes.txt', 'merge'],
    ['echo hi > /tmp/notes.txt', 'merge'],
    ['echo hi > ~/notes.txt', 'merge'],
    ['rm -rf build', 'worktree-write'],
    ['rm -rf /repo/src', 'merge'],
    ['cp a.txt /repo/a.txt', 'merge'],
    ['sed -i s/a/b/ f.ts', 'shell-other'],
    ['find . -name "*.ts" -delete', 'shell-other'],
    ['find . -name "*.ts"', 'read'],
    ['git push origin familiar/x', 'push'],
    ['gh pr create --title t --body b', 'open-pr'],
    ['gh pr merge 42 --squash', 'merge'],
    ['gh pr comment 42 --body hi', 'comment'],
    ['gh pr review 42 --approve', 'comment'],
    ['echo "unterminated', 'shell-other']
  ])('%s → %s', (command, expected, extra) => {
    expect(classes(bash(command, extra))).toContain(expected)
  })

  it("counts a write in the run's scratch folder as the worktree's, and nowhere else in /tmp", () => {
    const scratch = { scratchRoot: '/tmp/kleron-familiar/run1' }
    const lint =
      'npm run lint > /tmp/kleron-familiar/run1/lint.log 2>&1; tail -30 /tmp/kleron-familiar/run1/lint.log'
    expect(classes(bash(lint, scratch))).toContain('worktree-write')
    expect(
      classes(call('Write', { file_path: '/tmp/kleron-familiar/run1/a.ts' }, scratch))
    ).toContain('worktree-write')
    expect(classes(bash('echo hi > /tmp/notes.txt', scratch))).toContain('merge')
    expect(classes(bash('echo hi > /tmp/kleron-familiar/run2/x.log', scratch))).toContain('merge')
    expect(classes(bash('echo hi > /tmp/kleron-familiar/run1/x.log'))).toContain('merge')
  })

  it('follows a variable the command set when it writes through it', () => {
    const scratch = { scratchRoot: '/tmp/kleron-familiar/run1' }
    expect(classes(bash('S=/tmp/kleron-familiar/run1; tee $S/x.log', scratch))).toContain(
      'worktree-write'
    )
    // `export` still asks (it reaches child processes), but its variable is followed.
    expect(classes(bash('export S=/tmp/kleron-familiar/run1; echo > $S/x', scratch))).toEqual([
      'shell-other',
      'worktree-write',
      'read'
    ])
    expect(classes(bash('W=src; rm -rf $W/build'))).toContain('worktree-write')
    expect(classes(bash(`R=${MAIN}; cd $R && git commit -m x`))).toContain('merge')
    // Unset, set elsewhere, not a literal, or set for one command only: unknown.
    expect(classes(bash('echo hi > $S/x.log', scratch))).toContain('merge')
    expect(classes(bash('S=/tmp/kleron-familiar/run1 echo hi > $S/x.log', scratch))).toContain(
      'merge'
    )
    expect(classes(bash('S=$HOME; echo hi > $S/x.log', scratch))).toContain('merge')
    expect(classes(bash('S=~/x; echo hi > $S/y.log', scratch))).toContain('merge')
    expect(classes(bash(`S=/tmp/kleron-familiar/run1; S=$(pwd); echo > $S/x`, scratch))).toContain(
      'merge'
    )
    // Set in a subshell, it doesn't outlive it.
    expect(classes(bash('(S=/tmp/kleron-familiar/run1); echo hi > $S/x.log', scratch))).toContain(
      'merge'
    )
    // Pointing outside the worktree and scratch is still a write there.
    expect(classes(bash(`S=${MAIN}; echo hi > $S/notes.txt`))).toContain('merge')
  })

  it("counts the directive's own checks as run-checks, `npm test` included", () => {
    // Without them, only the delegate list counts.
    expect(classes(bash('npm test'))).toContain('shell-other')
  })

  it('classifies every segment of a chained command; the strictest wins', () => {
    const c = bash('npm run lint && git push origin familiar/x; ls | wc -l')
    expect(classes(c)).toEqual(['run-checks', 'push', 'read', 'read'])
    expect(classes(c)).toContain('push')
  })

  it("follows Kiro's `cd <root> &&` prefix", () => {
    const kiro = { brand: 'kiro' as const, cwd: WT }
    expect(classes(call('shell', { command: `cd ${WT} && git commit -m x` }, kiro))).toContain(
      'worktree-write'
    )
    expect(classes(call('shell', { command: `cd ${MAIN} && git commit -m x` }, kiro))).toContain(
      'merge'
    )
    // A `cd` inside a subshell does not outlive it.
    expect(classes(bash(`(cd ${MAIN}) && git commit -m x`))).toContain('worktree-write')
    expect(classes(bash(`cd ~ && git commit -m x`))).toContain('merge')
  })

  it('sees commands hidden in substitutions, sh -c, eval and xargs', () => {
    expect(classes(bash('echo $(git push origin familiar/x)'))).toContain('push')
    expect(classes(bash('bash -lc "git push origin familiar/x"'))).toContain('push')
    expect(classes(bash('eval git push origin familiar/x'))).toContain('push')
    expect(classes(bash('echo familiar/x | xargs -I {} git push origin {}'))).toContain('push')
    expect(classes(bash('FOO=1 timeout 5 git push origin familiar/x'))).toContain('push')
  })

  it("reads Codex's argv shell form", () => {
    const c = call('exec_command', { command: ['bash', '-lc', 'git push origin familiar/x'] })
    expect(classes({ ...c, brand: 'openai' })).toContain('push')
    expect(classes(call('shell', { command: ['git', 'status'] }))).toContain('read')
  })
})

describe('classify — tools', () => {
  it.each<[string, PolicyCall, ActionClass]>([
    ['Read', call('Read', { file_path: '/repo/src/a.ts' }), 'read'],
    ['Grep', call('Grep', { pattern: 'x' }), 'read'],
    [
      'ToolSearch',
      call('ToolSearch', { query: 'select:mcp__claude_ai_Gmail__send_message' }),
      'read'
    ],
    [
      'Write in worktree',
      call('Write', { file_path: `${WT}/src/a.ts`, content: '' }),
      'worktree-write'
    ],
    ['Edit relative', call('Edit', { file_path: 'src/a.ts' }), 'worktree-write'],
    ['Write to main checkout', call('Write', { file_path: '/repo/src/a.ts' }), 'merge'],
    ['Write escaping via ..', call('Write', { file_path: '../../repo/a.ts' }), 'merge'],
    ['NotebookEdit', call('NotebookEdit', { notebook_path: '/repo/n.ipynb' }), 'merge'],
    [
      'HTTP write_file',
      call('write_file', { path: 'a.ts' }, { brand: 'ollama' }),
      'worktree-write'
    ],
    ['Kiro fs_write', call('fs_write', { path: '/repo/a.ts' }, { brand: 'kiro' }), 'merge'],
    ['WebFetch', call('WebFetch', { url: 'https://x' }), 'unknown'],
    ['unknown tool', call('Frobnicate', {}), 'unknown'],
    ['MCP read verb', call('mcp__nuxt-ui-remote__get-component', {}), 'read'],
    ['unknown MCP tool', call('mcp__nuxt-ui-remote__assemble-page', {}), 'unknown'],
    [
      'unknown MCP via identity',
      call('anything', {}, { mcp: { server: 'linear', tool: 'create_issue' } }),
      'unknown'
    ]
  ])('%s', (_label, c, expected) => {
    expect(classes(c)).toContain(expected)
  })

  it('parses Codex apply_patch bodies', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: src/new.ts',
      '+x',
      `*** Update File: ${WT}/src/old.ts`,
      '*** Delete File: src/gone.ts',
      '*** End Patch'
    ].join('\n')
    const c = call('apply_patch', { command: ['apply_patch', patch] }, { brand: 'openai' })
    expect(classes(c)).toEqual(['worktree-write', 'worktree-write', 'worktree-write'])

    const outside = patch + '\n*** Update File: /repo/src/main.ts\n*** Move to: /repo/x.ts'
    expect(classes(call('apply_patch', { command: outside }, { brand: 'openai' }))).toContain(
      'merge'
    )
  })

  it.each<[string, unknown, ActionClass]>([
    ['kleron_kanban_get_board', {}, 'read'],
    ['kleron_wiki_update', { name: 'x' }, 'pm-write'],
    ['kleron_kanban_move_card', { taskId: 'A', status: 'in-review' }, 'pm-write'],
    ['kleron_kanban_move_card', { taskId: 'A', status: 'done' }, 'card-done'],
    ['kleron_kanban_update_card', { taskId: 'A', status: 'done' }, 'card-done'],
    ['kleron_change_settings', { key: 'x' }, 'config'],
    ['kleron_delegate', { prompt: 'x' }, 'worktree-write'],
    ['kleron_familiar_start', { title: 'x', brief: 'y' }, 'start-run'],
    ['kleron_kanban_delete_card', { taskId: 'A' }, 'unknown']
  ])('Kleron %s %j → %s', (tool, input, expected) => {
    expect(classes(call(`mcp__kleron__${tool}`, input))).toContain(expected)
    // HTTP brands call Kleron tools by bare name.
    expect(classes(call(tool, input, { brand: 'openrouter' }))).toContain(expected)
  })

  it.each<[string, ActionClass]>([
    ['mcp__claude_ai_Gmail__search_threads', 'read'],
    ['mcp__claude_ai_Gmail__create_draft', 'draft'],
    ['mcp__claude_ai_Gmail__send_message', 'send'],
    ['mcp__claude_ai_Gmail__label_thread', 'unknown'],
    ['mcp__claude_ai_Google_Calendar__list_events', 'read'],
    ['mcp__claude_ai_Google_Calendar__create_event', 'send'],
    ['mcp__claude_ai_Google_Drive__read_file_content', 'read'],
    ['mcp__claude_ai_Google_Drive__share_file', 'send'],
    ['mcp__claude_ai_Notion__notion-get-users', 'read'],
    ['mcp__claude_ai_Notion__notion-calendar-list-events', 'read'],
    ['mcp__claude_ai_Notion__notion-calendar-create-events', 'send'],
    ['mcp__claude_ai_Notion__notion-update-page', 'send'],
    ['mcp__claude_ai_Notion__notion-brand-new-tool', 'unknown'],
    ['mcp__claude_ai_Claude_Docs__read', 'read'],
    ['mcp__claude_ai_Claude_Docs__batch', 'send'],
    ['mcp__claude_ai_Slack__post_message', 'unknown']
  ])('connector %s → %s', (tool, expected) => {
    expect(classes(call(tool, {}))).toContain(expected)
  })

  it("matches a connector by the hook's mcp_server identity", () => {
    const c = call('send_message', {}, { mcp: { server: 'claude.ai Gmail', tool: 'send_message' } })
    expect(classes(c)).toContain('send')
  })
})

describe('classify — MCP read verbs and trust (§6, amended 2026-10-30)', () => {
  it.each<[string, ActionClass]>([
    ['mcp__nuxt-ui-remote__get-component', 'read'],
    ['mcp__nuxt-ui-remote__list_components', 'read'],
    ['mcp__linear__search_issues', 'read'],
    ['mcp__github__Fetch-File', 'read'],
    ['mcp__docs__lookup', 'read'],
    ['mcp__docs__describe_table', 'read'],
    ['mcp__docs__view', 'read'],
    ['mcp__docs__getaway', 'unknown'],
    ['mcp__docs__listen', 'unknown'],
    ['mcp__linear__create_issue', 'unknown'],
    ['mcp__github__merge_pull_request', 'unknown'],
    ['mcp__docs__resolve-library-id', 'unknown']
  ])('%s → %s', (tool, expected) => {
    expect(classes(call(tool, {}))).toContain(expected)
  })

  it('reads the verb from the identity a brand reports apart from the name', () => {
    const c = call('get_issue', {}, { mcp: { server: 'linear', tool: 'get_issue' } })
    expect(classes(c)).toContain('read')
  })

  it("keeps a connector's explicit classes ahead of the read-verb rule", () => {
    expect(classes(call('mcp__claude_ai_Gmail__send_message', {}))).toContain('send')
    expect(classes(call('mcp__claude_ai_Notion__notion-update-page', {}))).toContain('send')
    expect(classes(call('mcp__claude_ai_Google_Calendar__create_event', {}))).toContain('send')
    // A connector tool the table doesn't name still falls to the verb rule.
    expect(classes(call('mcp__claude_ai_Gmail__get_label', {}))).toContain('read')
    expect(classes(call('mcp__claude_ai_Gmail__label_thread', {}))).toContain('unknown')
  })

  it('matches a trusted server however the brand spells it', () => {
    expect(classes(call('mcp__nuxt-ui-remote__assemble-page', {}))).toContain('unknown')
  })

  it("narrows the access's list by a directive's (SK6)", () => {
    const access: McpTrust[] = [
      { server: 'linear', level: 'all' },
      { server: 'context7', level: 'read' }
    ]
    expect(narrowMcpTrust(access)).toEqual(access)
    // Dropping a server, lowering all to read, and never raising read to all.
    expect(
      narrowMcpTrust(access, [
        { server: 'linear', level: 'read' },
        { server: 'context7', level: 'all' },
        { server: 'github', level: 'all' }
      ])
    ).toEqual([
      { server: 'linear', level: 'read' },
      { server: 'context7', level: 'read' }
    ])
    expect(narrowMcpTrust(access, [])).toEqual([])
  })
})
