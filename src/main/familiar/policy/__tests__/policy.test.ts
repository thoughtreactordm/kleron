import { describe, expect, it } from 'vitest'
import { classifyConnector, connectorOf } from '../connectors'
import { classifyGh, classifyGit } from '../git'
import { parseShell } from '../shell'
import { kleronTool, patchFiles, shellCommand, stripPrefixes } from '../toolCall'
import type { ActionClass } from '../types'

const argv = (command: string): string[] => command.split(' ')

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

describe('classifyGit / classifyGh', () => {
  it.each<[string, ActionClass | 'local-write']>([
    ['log --oneline -5', 'read'],
    ['diff HEAD~1', 'read'],
    ['status', 'read'],
    ['config user.email', 'read'],
    ['config user.email a@b', 'shell-other'],
    ['branch -D main', 'shell-other'],
    ['remote set-url origin evil', 'shell-other'],
    ['commit -m wip', 'local-write'],
    ['push origin familiar/x', 'push']
  ])('git %s → %s', (command, expected) => {
    expect(classifyGit(argv(command), {}).class).toBe(expected)
  })

  it('reports where a local write lands', () => {
    expect(classifyGit(argv('-C /repo commit -m wip'), {}).chdir).toBe('/repo')
    expect(classifyGit(argv('--work-tree=/elsewhere add .'), {}).relocated).toBe(true)
  })

  it('flags a forced push', () => {
    const verdict = classifyGit(argv('push --force origin familiar/x'), {})
    expect(verdict.class).toBe('push')
    expect('git' in verdict && verdict.git?.forbidden).toBeTruthy()
  })

  it.each<[string, ActionClass]>([
    ['pr view 42', 'read'],
    ['run list --limit 5', 'read'],
    ['api repos/o/r/pulls', 'read'],
    ['api repos/o/r/issues -f title=x', 'shell-other'],
    ['pr create --title t --body b', 'open-pr'],
    ['pr merge 42 --squash', 'merge'],
    ['pr comment 42 --body hi', 'comment'],
    ['pr review 42 --approve', 'comment']
  ])('gh %s → %s', (command, expected) => {
    expect(classifyGh(argv(command), {}).class).toBe(expected)
  })

  it('names the PR a gh comment targets', () => {
    const verdict = classifyGh(argv('pr comment 42 --body hi'), {})
    expect('git' in verdict && verdict.git?.target).toBe('42')
  })
})

describe('connectors', () => {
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
  ])('%s → %s', (tool, expected) => {
    const c = connectorOf(tool)
    expect(c && classifyConnector(c.server, c.tool)).toBe(expected)
  })

  it("matches a connector by the hook's mcp_server identity", () => {
    const c = connectorOf('send_message', { server: 'claude.ai Gmail', tool: 'send_message' })
    expect(c && classifyConnector(c.server, c.tool)).toBe('send')
  })

  it('is not a connector for other MCP servers or plain tools', () => {
    expect(connectorOf('mcp__nuxt-ui-remote__get-component')).toBeUndefined()
    expect(connectorOf('Bash')).toBeUndefined()
  })
})

describe('toolCall', () => {
  it("reads Codex's argv shell form", () => {
    expect(shellCommand({ command: ['bash', '-lc', 'git push origin familiar/x'] })).toBe(
      'git push origin familiar/x'
    )
    expect(shellCommand({ command: ['git', 'commit', '-m', 'two words'] })).toBe(
      "git commit -m 'two words'"
    )
    expect(shellCommand({ cmd: 'ls' })).toBe('ls')
    expect(shellCommand({})).toBeUndefined()
  })

  it('parses Codex apply_patch bodies', () => {
    const patch = [
      '*** Begin Patch',
      '*** Add File: src/new.ts',
      '+x',
      '*** Update File: /wt/src/old.ts',
      '*** Delete File: src/gone.ts',
      '*** Move to: /repo/x.ts',
      '*** End Patch'
    ].join('\n')
    expect(patchFiles({ command: ['apply_patch', patch] })).toEqual([
      'src/new.ts',
      '/wt/src/old.ts',
      'src/gone.ts',
      '/repo/x.ts'
    ])
  })

  it('names a Kleron tool however the brand spells it', () => {
    expect(kleronTool({ tool: 'mcp__kleron__kleron_task_blocked' })).toBe('kleron_task_blocked')
    expect(kleronTool({ tool: 'kleron_task_blocked' })).toBe('kleron_task_blocked')
    expect(kleronTool({ tool: 'x', mcp: { server: 'Kleron', tool: 'kleron_wiki_read' } })).toBe(
      'kleron_wiki_read'
    )
    expect(kleronTool({ tool: 'mcp__other__kleron_task_blocked' })).toBeNull()
    expect(kleronTool({ tool: 'Bash' })).toBeNull()
  })

  it('drops env assignments and pass-through wrappers', () => {
    expect(stripPrefixes(argv('FOO=1 timeout 5 git push origin x'))).toEqual(
      argv('git push origin x')
    )
    expect(stripPrefixes(argv('env -u X A=1 nice -n 5 git status'))).toEqual(argv('git status'))
  })
})
