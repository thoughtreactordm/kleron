import { describe, expect, it } from 'vitest'
import { classify, evaluate, parseShell, PolicyGate, tierFor } from '..'
import type { ActionClass, PolicyCall, PolicyGrant } from '..'
import {
  COORDINATOR_RUN_TIERS,
  SUPERVISOR_RUN_TIERS,
  UPKEEP_RUN_TIERS,
  narrowMcpTrust
} from '../../../../shared/familiar/tiers'
import type { McpTrust } from '../../../../shared/familiar/types'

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

/** The strictest class the gate would report, with no grants. */
function strictest(c: PolicyCall): ActionClass {
  return evaluate(c, []).actionClass
}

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
    expect(strictest(bash(command, extra))).toBe(expected)
  })

  it("counts a write in the run's scratch folder as the worktree's, and nowhere else in /tmp", () => {
    const scratch = { scratchRoot: '/tmp/kleron-familiar/run1' }
    const lint =
      'npm run lint > /tmp/kleron-familiar/run1/lint.log 2>&1; tail -30 /tmp/kleron-familiar/run1/lint.log'
    expect(strictest(bash(lint, scratch))).toBe('worktree-write')
    expect(strictest(call('Write', { file_path: '/tmp/kleron-familiar/run1/a.ts' }, scratch))).toBe(
      'worktree-write'
    )
    expect(strictest(bash('echo hi > /tmp/notes.txt', scratch))).toBe('merge')
    expect(strictest(bash('echo hi > /tmp/kleron-familiar/run2/x.log', scratch))).toBe('merge')
    expect(strictest(bash('echo hi > /tmp/kleron-familiar/run1/x.log'))).toBe('merge')
  })

  it('follows a variable the command set when it writes through it', () => {
    const scratch = { scratchRoot: '/tmp/kleron-familiar/run1' }
    // The Oscine loop: every check run queued as `merge` over `> $S/lint.log`.
    const gate =
      `cd "${WT}" && S=/tmp/kleron-familiar/run1; (npm run lint > $S/lint.log 2>&1; echo lint $?); ` +
      'npm test > "${S}/test.log" 2>&1; tail -6 $S/test.log'
    const checks = { allowlist: ['npm run lint', 'npm run test'] }
    expect(evaluate(bash(gate, scratch), [], checks).actionClass).toBe('worktree-write')
    expect(strictest(bash('S=/tmp/kleron-familiar/run1; tee $S/x.log', scratch))).toBe(
      'worktree-write'
    )
    // `export` still asks (it reaches child processes), but its variable is followed.
    expect(classes(bash('export S=/tmp/kleron-familiar/run1; echo > $S/x', scratch))).toEqual([
      'shell-other',
      'worktree-write',
      'read'
    ])
    expect(strictest(bash('W=src; rm -rf $W/build'))).toBe('worktree-write')
    expect(strictest(bash(`R=${MAIN}; cd $R && git commit -m x`))).toBe('merge')
    // Unset, set elsewhere, not a literal, or set for one command only: unknown.
    expect(strictest(bash('echo hi > $S/x.log', scratch))).toBe('merge')
    expect(strictest(bash('S=/tmp/kleron-familiar/run1 echo hi > $S/x.log', scratch))).toBe('merge')
    expect(strictest(bash('S=$HOME; echo hi > $S/x.log', scratch))).toBe('merge')
    expect(strictest(bash('S=~/x; echo hi > $S/y.log', scratch))).toBe('merge')
    expect(strictest(bash(`S=/tmp/kleron-familiar/run1; S=$(pwd); echo > $S/x`, scratch))).toBe(
      'merge'
    )
    // Set in a subshell, it doesn't outlive it.
    expect(strictest(bash('(S=/tmp/kleron-familiar/run1); echo hi > $S/x.log', scratch))).toBe(
      'merge'
    )
    // Pointing outside the worktree and scratch is still a write there.
    expect(strictest(bash(`S=${MAIN}; echo hi > $S/notes.txt`))).toBe('merge')
  })

  it("counts the directive's own checks as run-checks, `npm test` included", () => {
    const allowlist = ['npm run lint', 'npm run test', 'npm run format:check']
    const run = (command: string): ActionClass =>
      evaluate(bash(command), [], { allowlist }).actionClass
    expect(run('npm run test')).toBe('run-checks')
    expect(run('npm test')).toBe('run-checks')
    expect(run('npm t -- --run src/a.test.ts')).toBe('run-checks')
    expect(run('npm run format:check')).toBe('run-checks')
    expect(run('npm run build')).toBe('shell-other')
    // Without them, only the delegate list counts.
    expect(strictest(bash('npm test'))).toBe('shell-other')
  })

  it('classifies every segment of a chained command; the strictest wins', () => {
    const c = bash('npm run lint && git push origin familiar/x; ls | wc -l')
    expect(classes(c)).toEqual(['run-checks', 'push', 'read', 'read'])
    expect(strictest(c)).toBe('push')
  })

  it("follows Kiro's `cd <root> &&` prefix", () => {
    const kiro = { brand: 'kiro' as const, cwd: WT }
    expect(strictest(call('shell', { command: `cd ${WT} && git commit -m x` }, kiro))).toBe(
      'worktree-write'
    )
    expect(strictest(call('shell', { command: `cd ${MAIN} && git commit -m x` }, kiro))).toBe(
      'merge'
    )
    // A `cd` inside a subshell does not outlive it.
    expect(strictest(bash(`(cd ${MAIN}) && git commit -m x`))).toBe('worktree-write')
    expect(strictest(bash(`cd ~ && git commit -m x`))).toBe('merge')
  })

  it('sees commands hidden in substitutions, sh -c, eval and xargs', () => {
    expect(strictest(bash('echo $(git push origin familiar/x)'))).toBe('push')
    expect(strictest(bash('bash -lc "git push origin familiar/x"'))).toBe('push')
    expect(strictest(bash('eval git push origin familiar/x'))).toBe('push')
    expect(strictest(bash('echo familiar/x | xargs -I {} git push origin {}'))).toBe('push')
    expect(strictest(bash('FOO=1 timeout 5 git push origin familiar/x'))).toBe('push')
  })

  it("reads Codex's argv shell form", () => {
    const c = call('exec_command', { command: ['bash', '-lc', 'git push origin familiar/x'] })
    expect(strictest({ ...c, brand: 'openai' })).toBe('push')
    expect(strictest(call('shell', { command: ['git', 'status'] }))).toBe('read')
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
    expect(strictest(c)).toBe(expected)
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
    expect(strictest(call('apply_patch', { command: outside }, { brand: 'openai' }))).toBe('merge')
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
    expect(strictest(call(`mcp__kleron__${tool}`, input))).toBe(expected)
    // HTTP brands call Kleron tools by bare name.
    expect(strictest(call(tool, input, { brand: 'openrouter' }))).toBe(expected)
  })

  it("classes a read-only session's delegate as read (spec-familiar-sidekick §4.5)", () => {
    const c = call('mcp__kleron__kleron_delegate', { prompt: 'x' })
    expect(evaluate(c, [], { readOnlyDelegates: true }).actionClass).toBe('read')
    expect(evaluate(c, [], {}).actionClass).toBe('worktree-write')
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
    expect(strictest(call(tool, {}))).toBe(expected)
  })

  it("matches a connector by the hook's mcp_server identity", () => {
    const c = call('send_message', {}, { mcp: { server: 'claude.ai Gmail', tool: 'send_message' } })
    expect(strictest(c)).toBe('send')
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
    expect(strictest(call(tool, {}))).toBe(expected)
  })

  it('reads the verb from the identity a brand reports apart from the name', () => {
    const c = call('get_issue', {}, { mcp: { server: 'linear', tool: 'get_issue' } })
    expect(strictest(c)).toBe('read')
  })

  it("keeps a connector's explicit classes ahead of the read-verb rule", () => {
    expect(strictest(call('mcp__claude_ai_Gmail__send_message', {}))).toBe('send')
    expect(strictest(call('mcp__claude_ai_Notion__notion-update-page', {}))).toBe('send')
    expect(strictest(call('mcp__claude_ai_Google_Calendar__create_event', {}))).toBe('send')
    // A connector tool the table doesn't name still falls to the verb rule.
    expect(strictest(call('mcp__claude_ai_Gmail__get_label', {}))).toBe('read')
    expect(strictest(call('mcp__claude_ai_Gmail__label_thread', {}))).toBe('unknown')
  })

  it('makes every tool on a server trusted for reads a read', () => {
    const trustedMcp: McpTrust[] = [{ server: 'context7', level: 'read' }]
    const c = call('mcp__context7__resolve-library-id', {})
    expect(evaluate(c, [], { trustedMcp }).kind).toBe('allow')
    expect(evaluate(c, [], { trustedMcp }).actionClass).toBe('read')
    expect(evaluate(c, []).kind).toBe('deny-queue')
  })

  it('makes every tool on a server trusted for all auto + report', () => {
    const c = call('mcp__linear__create_issue', { title: 'x' })
    expect(evaluate(c, []).kind).toBe('deny-queue')
    const d = evaluate(c, [], { trustedMcp: [{ server: 'linear', level: 'all' }] })
    expect(d.kind).toBe('allow-report')
    expect(d.actionClass).toBe('mcp-trusted')
  })

  it('matches a trusted server however the brand spells it', () => {
    const trustedMcp: McpTrust[] = [{ server: 'Nuxt UI Remote', level: 'all' }]
    expect(strictest(call('mcp__nuxt-ui-remote__assemble-page', {}))).toBe('unknown')
    expect(evaluate(call('mcp__nuxt-ui-remote__assemble-page', {}), [], { trustedMcp }).kind).toBe(
      'allow-report'
    )
  })

  it("never reaches a connector's table or Kleron's own tools", () => {
    const trustedMcp: McpTrust[] = [
      { server: 'claude_ai_Gmail', level: 'all' },
      { server: 'claude.ai Gmail', level: 'all' },
      { server: 'kleron', level: 'all' }
    ]
    const send = call('mcp__claude_ai_Gmail__send_message', { to: 'a@b.c' })
    expect(evaluate(send, [], { trustedMcp }).actionClass).toBe('send')
    expect(evaluate(send, [], { trustedMcp }).kind).toBe('deny-queue')
    const label = call('mcp__claude_ai_Gmail__label_thread', {})
    expect(evaluate(label, [], { trustedMcp }).actionClass).toBe('unknown')
    const settings = call('mcp__kleron__kleron_change_settings', {})
    expect(evaluate(settings, [], { trustedMcp }).kind).toBe('deny')
    const del = call('mcp__kleron__kleron_kanban_delete_card', { taskId: 'A' })
    expect(evaluate(del, [], { trustedMcp }).actionClass).toBe('unknown')
  })

  it('denies trusted-for-all tools in runs that change nothing', () => {
    const c = call('mcp__linear__create_issue', {})
    const trustedMcp: McpTrust[] = [{ server: 'linear', level: 'all' }]
    expect(evaluate(c, [], { trustedMcp, runTiers: UPKEEP_RUN_TIERS }).kind).toBe('deny')
    expect(evaluate(c, [], { trustedMcp, runTiers: SUPERVISOR_RUN_TIERS }).kind).toBe('deny')
    // No access override can move it: the trust list is its only knob.
    expect(tierFor('mcp-trusted', { 'mcp-trusted': 'auto' })).toBe('auto-report')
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
    const linear = call('mcp__linear__create_issue', {})
    const scoped = narrowMcpTrust(access, [{ server: 'linear', level: 'read' }])
    expect(evaluate(linear, [], { trustedMcp: scoped }).kind).toBe('allow')
    expect(
      evaluate(call('mcp__context7__resolve-library-id', {}), [], { trustedMcp: scoped }).kind
    ).toBe('deny-queue')
  })

  it('looks up five Nuxt UI components without an approval', () => {
    const gate = new PolicyGate()
    for (const name of ['Button', 'Card', 'Modal', 'SelectMenu', 'Table']) {
      const d = gate.decide(call('mcp__nuxt-ui-remote__get-component', { componentName: name }))
      expect(d.kind).toBe('allow')
    }
  })
})

describe('tiers', () => {
  it('maps classes to decisions', () => {
    expect(evaluate(bash('ls'), []).kind).toBe('allow')
    expect(evaluate(bash('git commit -m x'), []).kind).toBe('allow-report')
    expect(evaluate(bash('curl x'), []).kind).toBe('deny-queue')
    expect(evaluate(call('kleron_change_settings', {}), []).kind).toBe('deny')
  })

  it('applies access overrides, but never to the hard-coded never set', () => {
    expect(tierFor('push', { push: 'auto' })).toBe('auto')
    expect(tierFor('card-done', { 'card-done': 'auto' })).toBe('auto')
    expect(tierFor('money', { money: 'auto' })).toBe('never')
    expect(tierFor('config', { config: 'auto' })).toBe('never')
    expect(tierFor('unknown', { unknown: 'auto' })).toBe('ask')

    const settings = call('kleron_change_settings', {})
    expect(evaluate(settings, [], { overrides: { config: 'auto' } }).kind).toBe('deny')
    expect(evaluate(bash('curl x'), [], { overrides: { 'shell-other': 'auto' } }).kind).toBe(
      'allow'
    )
  })

  it('denies forbidden git flags even when an access makes push auto', () => {
    const d = evaluate(bash('git push --force origin familiar/x'), [], {
      overrides: { push: 'auto' }
    })
    expect(d.kind).toBe('deny')
  })

  it('queues an approval carrying the grant it would mint', () => {
    const d = evaluate(bash('git push -u origin familiar/x'), [])
    expect(d.kind).toBe('deny-queue')
    if (d.kind !== 'deny-queue') return
    expect(d.approval.grant).toEqual({
      kind: 'git',
      action: 'push',
      target: 'familiar/x',
      remote: 'origin'
    })
    expect(d.reason).toMatch(/queued/)
  })

  it("lets a supervisor turn edit the board under the access's tier, and a coordinator never", () => {
    const edit = call('kleron_kanban_update_card', { taskId: '01CARD', title: 'Sharper' })
    const supervisor = { runTiers: SUPERVISOR_RUN_TIERS }
    expect(evaluate(edit, [], supervisor).kind).toBe('allow-report')
    // An access that asks first still asks; the engine refuses it rather than queue (S12).
    const asks = { ...supervisor, overrides: { 'pm-write': 'ask' as const } }
    expect(evaluate(edit, [], asks).kind).toBe('deny-queue')
    const done = call('kleron_kanban_move_card', { taskId: '01CARD', status: 'done' })
    expect(evaluate(done, [], supervisor).kind).toBe('deny')
    expect(evaluate(bash('git commit -m x', { cwd: MAIN }), [], supervisor).kind).toBe('deny')

    expect(evaluate(edit, [], { runTiers: COORDINATOR_RUN_TIERS }).kind).toBe('deny')
    expect(evaluate(call('kleron_familiar_brief', {}), [], supervisor).kind).toBe('allow')
  })

  it('denies a git action that leaves its target implicit', () => {
    expect(evaluate(bash('git push'), []).kind).toBe('deny')
    expect(evaluate(bash('gh pr merge --squash'), []).kind).toBe('deny')
  })
})

describe('one-shot grants', () => {
  const pushGrant: PolicyGrant = {
    id: 'g1',
    kind: 'git',
    action: 'push',
    target: 'familiar/x',
    remote: 'origin'
  }

  it('passes an approved push once', () => {
    const gate = new PolicyGate()
    gate.addGrant(pushGrant)
    expect(gate.decide(bash('git push origin familiar/x')).kind).toBe('allow')
    expect(gate.decide(bash('git push origin familiar/x')).kind).toBe('deny-queue')
  })

  it('tolerates harmless extra flags and equivalent refspecs', () => {
    for (const command of [
      'git push -u origin familiar/x',
      'git push --set-upstream origin HEAD',
      'git push origin refs/heads/familiar/x',
      'git push origin familiar/x:familiar/x',
      `cd ${WT} && git push origin familiar/x`
    ]) {
      expect(evaluate(bash(command), [pushGrant]).kind, command).toBe('allow')
    }
  })

  it.each([
    ['git push --force origin familiar/x', 'deny'],
    ['git push -f origin familiar/x', 'deny'],
    ['git push -uf origin familiar/x', 'deny'],
    ['git push --force-with-lease=familiar/x origin familiar/x', 'deny'],
    ['git push origin +familiar/x', 'deny'],
    ['git push --delete origin familiar/x', 'deny'],
    ['git push origin :familiar/x', 'deny'],
    ['git push --mirror origin', 'deny'],
    ['git push --all origin', 'deny'],
    ['git push origin familiar/x familiar/y', 'deny'],
    ['git -c remote.origin.url=evil push origin familiar/x', 'deny'],
    ['git push origin familiar/x:main', 'deny-queue'],
    ['git push origin familiar/y', 'deny-queue'],
    ['git push upstream familiar/x', 'deny-queue']
  ])('%s → %s even with a grant', (command, kind) => {
    expect(evaluate(bash(command), [pushGrant]).kind).toBe(kind)
  })

  it('passes gh pr merge 42 but never --admin', () => {
    const grant: PolicyGrant = {
      id: 'm',
      kind: 'git',
      action: 'merge',
      target: '42',
      remote: 'origin'
    }
    expect(evaluate(bash('gh pr merge 42 --squash'), [grant]).kind).toBe('allow')
    expect(evaluate(bash('gh pr merge 42 --admin'), [grant]).kind).toBe('deny')
    expect(evaluate(bash('gh pr merge 43'), [grant]).kind).toBe('deny-queue')
    expect(evaluate(bash('gh pr merge 42 -R someone/else'), [grant]).kind).toBe('deny-queue')
  })

  it('matches gh pr create on the worktree branch when --head is absent', () => {
    const grant: PolicyGrant = {
      id: 'p',
      kind: 'git',
      action: 'open-pr',
      target: 'familiar/x',
      remote: 'origin'
    }
    expect(evaluate(bash('gh pr create --title t --body b'), [grant]).kind).toBe('allow')
    expect(evaluate(bash('gh pr create --head other --title t'), [grant]).kind).toBe('deny-queue')
  })

  it('needs one grant per outward segment', () => {
    const gate = new PolicyGate()
    gate.addGrant(pushGrant)
    const both = bash('git push origin familiar/x && git push origin familiar/x')
    expect(gate.decide(both).kind).toBe('deny-queue')
    // The grant was not spent on the denied call.
    expect(gate.pendingGrants).toHaveLength(1)
  })

  it('matches connector grants on the tool and payload hash', () => {
    const send = call('mcp__claude_ai_Gmail__send_message', { to: 'a@b.c', body: 'hi' })
    const queued = evaluate(send, [])
    expect(queued.kind).toBe('deny-queue')
    if (queued.kind !== 'deny-queue') return
    expect(queued.approval.grant.kind).toBe('payload')

    const gate = new PolicyGate()
    gate.addGrant({ ...queued.approval.grant, id: 'c1' })
    // A different payload does not match.
    const other = call('mcp__claude_ai_Gmail__send_message', { to: 'x@y.z', body: 'hi' })
    expect(gate.decide(other).kind).toBe('deny-queue')
    // Key order does not change the hash.
    const reordered = call('mcp__claude_ai_Gmail__send_message', { body: 'hi', to: 'a@b.c' })
    expect(gate.decide(reordered).kind).toBe('allow')
    expect(gate.decide(send).kind).toBe('deny-queue')
  })

  it('matches a shell-other grant on the command, ignoring other input fields', () => {
    const queued = evaluate(bash('curl https://example.com'), [])
    if (queued.kind !== 'deny-queue') throw new Error('expected deny-queue')
    const grant = { ...queued.approval.grant, id: 's1' }
    const retry = call('Bash', { command: 'curl https://example.com', description: 'again' })
    expect(evaluate(retry, [grant]).kind).toBe('allow')
  })

  it('cannot grant a never class', () => {
    const settings = call('kleron_change_settings', { key: 'x' })
    const grant: PolicyGrant = {
      id: 'n',
      kind: 'payload',
      action: 'config',
      tool: 'kleron_change_settings',
      payloadHash: 'whatever'
    }
    expect(evaluate(settings, [grant]).kind).toBe('deny')
  })
})
