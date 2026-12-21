import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser } = await import('../ClaudeStreamParser')

function createParser(): {
  feed: (lines: Array<string | Record<string, unknown>>) => StreamEvent[]
} {
  const all: StreamEvent[] = []
  const parser = new ClaudeStreamParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => all.push(e),
    () => {},
    () => {},
    'stream-session'
  )
  return {
    feed(lines) {
      const start = all.length
      const ndjson = lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n')
      parser.feed(ndjson + '\n')
      return all.slice(start)
    }
  }
}

describe('ClaudeStreamParser - slash commands & local-command output', () => {
  it('emits filtered agent:commands from system/init slash_commands, hiding terminal-only and clashing entries', () => {
    const { feed } = createParser()
    const events = feed([
      {
        type: 'system',
        subtype: 'init',
        model: 'claude-sonnet-5-5',
        session_id: 's1',
        slash_commands: [
          'init',
          'security-review',
          'context',
          'usage',
          'frontend-design:frontend-design',
          'anthropic-skills:pdf',
          // Terminal-only
          'doctor',
          'heapdump',
          'reload-plugins',
          'reload-skills',
          'custom-tui-only',
          // Internal
          '__remote-workflow',
          'workflow-launch-exec',
          // Clashing with Kleron controls
          'model',
          'effort',
          'fast',
          'rename',
          'mcp',
          'config',
          'color',
          'output-style',
          'autocompact'
        ],
        terminal_slash_commands: ['doctor', 'custom-tui-only'],
        skills: ['frontend-design:frontend-design', 'anthropic-skills:pdf']
      }
    ])

    const cmdEvents = events.filter((e) => e.type === 'agent:commands')
    expect(cmdEvents).toHaveLength(1)
    const commands = cmdEvents[0].commands ?? []
    expect(commands.map((c) => c.name)).toEqual([
      'init',
      'security-review',
      'context',
      'usage',
      'frontend-design:frontend-design',
      'anthropic-skills:pdf'
    ])
    expect(commands.find((c) => c.name === 'context')?.description).toBe(
      'Show current context usage'
    )
    expect(commands.find((c) => c.name === 'frontend-design:frontend-design')).toEqual({
      name: 'frontend-design:frontend-design',
      description: 'Claude skill',
      kind: 'skill'
    })
  })

  it('upgrades to rich descriptions on system/commands_changed and does not regress on later init events', () => {
    const { feed } = createParser()
    const turn1 = feed([
      {
        type: 'system',
        subtype: 'init',
        model: 'claude-sonnet-5-5',
        slash_commands: ['context', 'anthropic-skills:pdf', 'code-review'],
        skills: ['anthropic-skills:pdf']
      }
    ])
    expect(turn1.filter((e) => e.type === 'agent:commands')).toHaveLength(1)

    const rich = feed([
      {
        type: 'system',
        subtype: 'commands_changed',
        commands: [
          {
            name: 'context',
            description: 'Show current context usage',
            argumentHint: '',
            builtin: true
          },
          {
            name: 'code-review',
            description: 'Review the current diff for bugs',
            argumentHint: '[<branch>]',
            aliases: ['review'],
            builtin: true
          },
          {
            name: 'pdf',
            description: 'Read, create, and transform PDF files.',
            argumentHint: '',
            aliases: ['anthropic-skills:pdf']
          },
          // TUI MCP display name with spaces — must be dropped
          {
            name: 'notion:make-page (MCP)',
            description: 'Turn work into a Notion page'
          },
          // Clashing built-in — must be dropped
          {
            name: 'model',
            description: 'Set the AI model',
            builtin: true
          }
        ]
      }
    ])
    const richCmds = rich.find((e) => e.type === 'agent:commands')?.commands ?? []
    expect(richCmds).toEqual([
      { name: 'context', description: 'Show current context usage', kind: 'builtin' },
      {
        name: 'code-review',
        description: 'Review the current diff for bugs',
        hint: '[<branch>]',
        kind: 'builtin'
      },
      {
        name: 'pdf',
        description: 'Read, create, and transform PDF files.',
        kind: 'skill'
      }
    ])

    // Subsequent turn's init with the same slash_commands does not regress or re-emit.
    const turn2 = feed([
      {
        type: 'system',
        subtype: 'init',
        model: 'claude-sonnet-5-5',
        slash_commands: ['context', 'anthropic-skills:pdf', 'code-review'],
        skills: ['anthropic-skills:pdf']
      }
    ])
    expect(turn2.filter((e) => e.type === 'agent:commands')).toHaveLength(0)
  })

  it('extracts <local-command-stdout> and <local-command-stderr> from replayed user frames and strips ANSI', () => {
    const { feed } = createParser()
    const events = feed([
      {
        type: 'user',
        isReplay: true,
        local_command_run: { command: 'context', args: '' },
        message: {
          role: 'user',
          content:
            '<local-command-stdout>\u001b[1mContext Usage\u001b[0m\n3% used</local-command-stdout>'
        }
      },
      {
        type: 'user',
        isReplay: true,
        local_command_run: { command: 'usage', args: '' },
        message: {
          role: 'user',
          content: '<local-command-stderr>Rate limit unavailable</local-command-stderr>'
        }
      }
    ])

    expect(events.find((e) => e.type === 'agent:reasoning')?.content).toBe('Context Usage\n3% used')
    expect(events.find((e) => e.type === 'agent:warning')?.message).toBe('Rate limit unavailable')
  })

  it('skips <local-command-stdout> for /compact so the compaction divider is not duplicated', () => {
    const { feed } = createParser()
    const events = feed([
      {
        type: 'user',
        isReplay: true,
        local_command_run: { command: 'compact', args: '' },
        message: {
          role: 'user',
          content: '<local-command-stdout>Compacted </local-command-stdout>'
        }
      }
    ])
    expect(events).toEqual([])
  })

  it('renders synthetic local-command assistant output once without duplicating on result', () => {
    const { feed } = createParser()
    const events = feed([
      { type: 'system', subtype: 'init', model: 'claude-haiku-5-5' },
      {
        type: 'assistant',
        local_command_source: '<local-command-stdout>## Context Usage\n3%</local-command-stdout>',
        local_command_run: { command: 'context', args: '' },
        message: {
          id: 'syn-1',
          model: '<synthetic>',
          role: 'assistant',
          content: [{ type: 'text', text: '\u001b[32m## Context Usage\u001b[0m\n3%' }]
        }
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        local_command: 'context',
        result: '## Context Usage\n3%'
      }
    ])

    const reasoning = events.filter((e) => e.type === 'agent:reasoning')
    expect(reasoning).toHaveLength(1)
    expect(reasoning[0].content).toBe('## Context Usage\n3%')
  })

  it('falls back to result text when a local command emits no assistant or user output frame', () => {
    const { feed } = createParser()
    const events = feed([
      { type: 'system', subtype: 'init', model: 'claude-haiku-5-5' },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        local_command: 'usage',
        result: 'Current session: 3% used'
      }
    ])

    const reasoning = events.filter((e) => e.type === 'agent:reasoning')
    expect(reasoning).toHaveLength(1)
    expect(reasoning[0].content).toBe('Current session: 3% used')
  })
})
