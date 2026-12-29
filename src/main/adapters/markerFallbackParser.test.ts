import { describe, expect, it } from 'vitest'
import {
  flushMarkerScan,
  initialMarkerScanState,
  scanMarkers,
  scanNativeJsonToolCalls
} from './markerFallbackParser'
import {
  formatMarkerResult,
  type MarkerDirective,
  type MarkerScanState
} from '../../shared/adapters/markerGrammar'

/** Feed `chunks` through the streaming scanner; return accumulated output. */
function run(chunks: string[]): { directives: MarkerDirective[]; cleaned: string } {
  const state: MarkerScanState = initialMarkerScanState()
  const directives: MarkerDirective[] = []
  let cleaned = ''
  for (const chunk of chunks) {
    const res = scanMarkers(chunk, state)
    directives.push(...res.directives)
    cleaned += res.cleanedText
    state.inFence = res.state.inFence
    state.carry = res.state.carry
  }
  cleaned += flushMarkerScan(state)
  return { directives, cleaned }
}

/** Convenience: scan a whole string delivered as one chunk. */
function scanWhole(text: string): { directives: MarkerDirective[]; cleaned: string } {
  return run([text])
}

describe('scanMarkers — basic parsing', () => {
  it('parses a glyph directive and strips it from the displayed text', () => {
    const { directives, cleaned } = scanWhole(
      'Working ⟦KLERON:progress {"message":"halfway"}⟧ on it.'
    )
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('progress')
    expect(directives[0].payload).toEqual({ message: 'halfway' })
    expect(cleaned).toBe('Working  on it.')
  })

  it('parses the ASCII alias form', () => {
    const { directives, cleaned } = scanWhole('Ask: [[KLERON:progress {"message":"hi"}]] done')
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('progress')
    expect(directives[0].payload).toEqual({ message: 'hi' })
    expect(cleaned).toBe('Ask:  done')
  })

  it('parses multiple directives in one chunk', () => {
    const { directives, cleaned } = scanWhole(
      '⟦KLERON:progress {"message":"a"}⟧ mid ⟦KLERON:progress {"message":"b"}⟧'
    )
    expect(directives.map((d) => (d.payload as { message: string }).message)).toEqual(['a', 'b'])
    expect(cleaned).toBe(' mid ')
  })

  it('leaves plain text untouched', () => {
    const { directives, cleaned } = scanWhole('just some prose with no markers')
    expect(directives).toHaveLength(0)
    expect(cleaned).toBe('just some prose with no markers')
  })

  it('records a zero-width span at the strip point', () => {
    const { directives } = scanWhole('ab⟦KLERON:progress {"message":"x"}⟧cd')
    expect(directives[0].start).toBe(2)
    expect(directives[0].end).toBe(2)
  })
})

describe('scanMarkers — every verb payload', () => {
  const cases: { verb: string; label?: string; json: string; expected: unknown }[] = [
    {
      verb: 'ask_user',
      json: '{"questions":[{"question":"Tabs or spaces?","options":[{"label":"Tabs"},{"label":"Spaces"}]}]}',
      expected: {
        questions: [
          { question: 'Tabs or spaces?', options: [{ label: 'Tabs' }, { label: 'Spaces' }] }
        ]
      }
    },
    {
      verb: 'propose_plan',
      json: '{"plan":"step 1\\nstep 2"}',
      expected: { plan: 'step 1\nstep 2' }
    },
    {
      verb: 'task_create',
      json: '{"subject":"Refactor auth","activeForm":"Refactoring auth"}',
      expected: { subject: 'Refactor auth', activeForm: 'Refactoring auth' }
    },
    {
      verb: 'task_update',
      json: '{"taskId":"T1","status":"in_progress"}',
      expected: { taskId: 'T1', status: 'in_progress' }
    },
    { verb: 'progress', json: '{"message":"done"}', expected: { message: 'done' } },
    {
      verb: 'create_artifact',
      json: '{"type":"html","title":"Sales dashboard","path":".kleron/tmp/dash.html"}',
      expected: { type: 'html', title: 'Sales dashboard', path: '.kleron/tmp/dash.html' }
    },
    {
      verb: 'create_artifact',
      label: 'create_artifact (new version of an existing id)',
      json: '{"id":"01k-dash","type":"svg","title":"Logo","path":"/tmp/logo.svg","network":["https://cdn.example.com"]}',
      expected: {
        id: '01k-dash',
        type: 'svg',
        title: 'Logo',
        path: '/tmp/logo.svg',
        network: ['https://cdn.example.com']
      }
    },
    { verb: 'read_file', json: '{"path":"package.json"}', expected: { path: 'package.json' } },
    {
      verb: 'write_file',
      json: '{"path":"a.txt","content":"hi"}',
      expected: { path: 'a.txt', content: 'hi' }
    },
    {
      verb: 'edit_file',
      json: '{"path":"a.ts","old_string":"x","new_string":"y","replace_all":true}',
      expected: { path: 'a.ts', old_string: 'x', new_string: 'y', replace_all: true }
    },
    { verb: 'list_dir', json: '{"path":"src"}', expected: { path: 'src' } },
    {
      verb: 'bash',
      json: '{"command":"git status","timeout_ms":5000}',
      expected: { command: 'git status', timeout_ms: 5000 }
    }
  ]

  for (const { verb, label, json, expected } of cases) {
    it(`parses ${label ?? verb}`, () => {
      const { directives } = scanWhole(`⟦KLERON:${verb} ${json}⟧`)
      expect(directives).toHaveLength(1)
      expect(directives[0].verb).toBe(verb)
      expect(directives[0].payload).toEqual(expected)
    })
  }
})

describe('scanMarkers — streaming across chunks', () => {
  it('reassembles a directive split mid-opener', () => {
    const { directives, cleaned } = run(['before ⟦KLE', 'RON:progress {"message":"ok"}⟧ after'])
    expect(directives).toHaveLength(1)
    expect(directives[0].payload).toEqual({ message: 'ok' })
    expect(cleaned).toBe('before  after')
  })

  it('reassembles a directive split inside the JSON payload', () => {
    const { directives, cleaned } = run([
      '⟦KLERON:write_file {"path":"a.txt","con',
      'tent":"hello world"}⟧'
    ])
    expect(directives).toHaveLength(1)
    expect(directives[0].payload).toEqual({ path: 'a.txt', content: 'hello world' })
    expect(cleaned).toBe('')
  })

  it('reassembles a directive split right before the closer', () => {
    const { directives } = run(['⟦KLERON:progress {"message":"x"}', '⟧'])
    expect(directives).toHaveLength(1)
    expect(directives[0].payload).toEqual({ message: 'x' })
  })

  it('reassembles an ASCII directive split inside its `]]` closer', () => {
    const { directives, cleaned } = run(['[[KLERON:progress {"message":"x"}]', ']'])
    expect(directives).toHaveLength(1)
    expect(cleaned).toBe('')
  })

  it('does not emit a partial opener as display text prematurely', () => {
    const state = initialMarkerScanState()
    const first = scanMarkers('text ⟦KLER', state)
    expect(first.cleanedText).toBe('text ')
    expect(first.state.carry).toBe('⟦KLER')
  })

  it('reassembles a create_artifact directive split across three chunks', () => {
    const { directives, cleaned } = run([
      'Published it.\n⟦KLERON:create_arti',
      'fact {"id":"01k-dash","type":"html","tit',
      'le":"Sales dashboard","path":"dash.html"}⟧'
    ])
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('create_artifact')
    expect(directives[0].payload).toEqual({
      id: '01k-dash',
      type: 'html',
      title: 'Sales dashboard',
      path: 'dash.html'
    })
    expect(cleaned).toBe('Published it.\n')
  })

  it('one char at a time still parses exactly once', () => {
    const src = 'go ⟦KLERON:task_create {"subject":"Do it"}⟧ now'
    const { directives, cleaned } = run([...src])
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('task_create')
    expect(cleaned).toBe('go  now')
  })
})

describe('scanMarkers — fenced code suppression', () => {
  it('ignores a directive inside a fenced block', () => {
    const src = ['```\n', '⟦KLERON:progress {"message":"nope"}⟧\n', '```'].join('')
    const { directives, cleaned } = scanWhole(src)
    expect(directives).toHaveLength(0)
    expect(cleaned).toBe(src)
  })

  it('parses a directive after a fence closes', () => {
    const { directives, cleaned } = scanWhole(
      '```\ncode ⟦KLERON:progress {"message":"in"}⟧\n```\n⟦KLERON:progress {"message":"out"}⟧'
    )
    expect(directives).toHaveLength(1)
    expect(directives[0].payload).toEqual({ message: 'out' })
    expect(cleaned).toBe('```\ncode ⟦KLERON:progress {"message":"in"}⟧\n```\n')
  })

  it('tracks fence state across a chunk boundary that splits the fence', () => {
    const { directives } = run(['text ``', '`\n⟦KLERON:progress {"message":"hidden"}⟧\n```'])
    expect(directives).toHaveLength(0)
  })

  // The artifact flow puts the two most fence-adjacent things next to each
  // other: a model shows the HTML it just wrote, then publishes it. The
  // directive inside the fence is illustration; only the one after it acts.
  it('ignores a fenced create_artifact example but runs the real one after it', () => {
    const src =
      '```html\n<h1>hi</h1>\n⟦KLERON:create_artifact {"type":"html","title":"Demo","path":"demo.html"}⟧\n```\n' +
      '⟦KLERON:create_artifact {"type":"html","title":"Demo","path":"demo.html"}⟧'
    const { directives, cleaned } = scanWhole(src)
    expect(directives).toHaveLength(1)
    expect(directives[0].payload).toEqual({ type: 'html', title: 'Demo', path: 'demo.html' })
    expect(cleaned).toBe(src.slice(0, src.lastIndexOf('⟦')))
  })

  it('does not treat backticks inside a directive JSON as a fence', () => {
    const { directives, cleaned } = scanWhole('⟦KLERON:bash {"command":"echo ```hi```"}⟧ done')
    expect(directives).toHaveLength(1)
    expect(directives[0].payload).toEqual({ command: 'echo ```hi```' })
    expect(cleaned).toBe(' done')
  })
})

describe('scanMarkers — malformed input is preserved', () => {
  it('keeps a directive with invalid JSON verbatim', () => {
    const { directives, cleaned } = scanWhole('⟦KLERON:progress {not json}⟧')
    expect(directives).toHaveLength(0)
    expect(cleaned).toBe('⟦KLERON:progress {not json}⟧')
  })

  it('keeps an unknown verb verbatim', () => {
    const { directives, cleaned } = scanWhole('⟦KLERON:teleport {"x":1}⟧')
    expect(directives).toHaveLength(0)
    expect(cleaned).toBe('⟦KLERON:teleport {"x":1}⟧')
  })

  it('recovers an opener that is never a real directive', () => {
    const { directives, cleaned } = scanWhole('see ⟦KLERON: the set {a} and {b} end')
    expect(directives).toHaveLength(0)
    expect(cleaned).toBe('see ⟦KLERON: the set {a} and {b} end')
  })

  it('does not let a `]]` inside JSON truncate an ASCII directive', () => {
    const { directives, cleaned } = scanWhole(
      '[[KLERON:ask_user {"questions":[{"question":"q","options":[{"label":"a"}]}]}]] x'
    )
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('ask_user')
    expect(cleaned).toBe(' x')
  })
})

describe('scanNativeJsonToolCalls — shape recognition', () => {
  it('recognizes {"name":"<verb>","arguments":{…}}', () => {
    const text = '{"name":"read_file","arguments":{"path":"src/x.ts"}}'
    const { directives } = scanNativeJsonToolCalls(text)
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('read_file')
    expect(directives[0].payload).toEqual({ path: 'src/x.ts' })
  })

  it('recognizes {"tool":"<verb>","arguments":{…}}', () => {
    const { directives } = scanNativeJsonToolCalls(
      '{"tool":"bash","arguments":{"command":"git status"}}'
    )
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('bash')
    expect(directives[0].payload).toEqual({ command: 'git status' })
  })

  it('recognizes {"function":"<verb>","parameters":{…}}', () => {
    const { directives } = scanNativeJsonToolCalls(
      '{"function":"list_dir","parameters":{"path":"src"}}'
    )
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('list_dir')
    expect(directives[0].payload).toEqual({ path: 'src' })
  })

  it('recognizes {"name":"<verb>","input":{…}}', () => {
    const { directives } = scanNativeJsonToolCalls(
      '{"name":"progress","input":{"message":"halfway"}}'
    )
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('progress')
    expect(directives[0].payload).toEqual({ message: 'halfway' })
  })

  it('recognizes the nested OpenAI tool_calls shape', () => {
    const text =
      '{"type":"function","function":{"name":"write_file","arguments":{"path":"a.txt","content":"hi"}}}'
    const { directives } = scanNativeJsonToolCalls(text)
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('write_file')
    expect(directives[0].payload).toEqual({ path: 'a.txt', content: 'hi' })
  })

  it('handles stringified arguments', () => {
    const text = '{"name":"bash","arguments":"{\\"command\\":\\"ls\\"}"}'
    const { directives } = scanNativeJsonToolCalls(text)
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('bash')
    expect(directives[0].payload).toEqual({ command: 'ls' })
  })

  it('ignores JSON with an unknown verb', () => {
    const { directives } = scanNativeJsonToolCalls('{"name":"teleport","arguments":{"x":1}}')
    expect(directives).toHaveLength(0)
  })

  it('ignores JSON that has no arguments-like key', () => {
    const { directives } = scanNativeJsonToolCalls('{"name":"read_file","data":{"path":"x"}}')
    expect(directives).toHaveLength(0)
  })

  it('ignores a plain JSON object that is not a tool call', () => {
    const { directives } = scanNativeJsonToolCalls('{"key":"value","other":123}')
    expect(directives).toHaveLength(0)
  })

  it('ignores arrays', () => {
    const { directives } = scanNativeJsonToolCalls('[1, 2, 3]')
    expect(directives).toHaveLength(0)
  })
})

describe('scanNativeJsonToolCalls — extraction from prose', () => {
  it('extracts a bare JSON tool call embedded in prose', () => {
    const text = 'Let me read that file.\n{"name":"read_file","arguments":{"path":"a.txt"}}\nDone.'
    const { directives, cleanedText } = scanNativeJsonToolCalls(text)
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('read_file')
    expect(cleanedText).toBe('Let me read that file.\n\nDone.')
  })

  it('extracts JSON inside a fenced code block', () => {
    const text =
      'Here is my action:\n```json\n{"name":"bash","arguments":{"command":"ls"}}\n```\nWaiting.'
    const { directives } = scanNativeJsonToolCalls(text)
    expect(directives).toHaveLength(1)
    expect(directives[0].verb).toBe('bash')
    expect(directives[0].payload).toEqual({ command: 'ls' })
  })

  it('extracts multiple tool calls from one response', () => {
    const text =
      '{"name":"read_file","arguments":{"path":"a.ts"}}\n' +
      '{"name":"read_file","arguments":{"path":"b.ts"}}'
    const { directives } = scanNativeJsonToolCalls(text)
    expect(directives).toHaveLength(2)
    expect(directives[0].payload).toEqual({ path: 'a.ts' })
    expect(directives[1].payload).toEqual({ path: 'b.ts' })
  })

  it('returns the original text when no tool calls are found', () => {
    const text = 'Just some prose with {curly braces} in it.'
    const { directives, cleanedText } = scanNativeJsonToolCalls(text)
    expect(directives).toHaveLength(0)
    expect(cleanedText).toBe(text)
  })

  it('records the raw JSON span on each directive', () => {
    const text = 'ab{"name":"progress","arguments":{"message":"x"}}cd'
    const { directives } = scanNativeJsonToolCalls(text)
    expect(directives[0].raw).toBe('{"name":"progress","arguments":{"message":"x"}}')
    expect(directives[0].start).toBe(2)
    expect(directives[0].end).toBe(49)
  })
})

describe('scanNativeJsonToolCalls — every verb', () => {
  const cases: { verb: string; args: Record<string, unknown> }[] = [
    { verb: 'read_file', args: { path: 'x.ts' } },
    { verb: 'write_file', args: { path: 'x.ts', content: 'hi' } },
    { verb: 'edit_file', args: { path: 'x.ts', old_string: 'a', new_string: 'b' } },
    { verb: 'list_dir', args: { path: 'src' } },
    { verb: 'bash', args: { command: 'echo hi' } },
    { verb: 'ask_user', args: { questions: [{ question: 'q', options: [{ label: 'a' }] }] } },
    { verb: 'propose_plan', args: { plan: 'step 1' } },
    { verb: 'task_create', args: { subject: 'Do it' } },
    { verb: 'task_update', args: { taskId: 'T1', status: 'in_progress' } },
    { verb: 'progress', args: { message: 'halfway' } }
  ]

  for (const { verb, args } of cases) {
    it(`parses ${verb}`, () => {
      const text = JSON.stringify({ name: verb, arguments: args })
      const { directives } = scanNativeJsonToolCalls(text)
      expect(directives).toHaveLength(1)
      expect(directives[0].verb).toBe(verb)
      expect(directives[0].payload).toEqual(args)
    })
  }
})

describe('formatMarkerResult', () => {
  it('renders the canonical glyph result envelope', () => {
    const out = formatMarkerResult('ask_user', { choice: 'Tabs' })
    expect(out).toBe('⟦KLERON:result {"verb":"ask_user","payload":{"choice":"Tabs"}}⟧')
  })

  it('round-trips back through the scanner-agnostic JSON envelope', () => {
    const out = formatMarkerResult('bash', { exitCode: 0, output: 'ok' })
    const inner = out.slice('⟦KLERON:result '.length, -'⟧'.length)
    expect(JSON.parse(inner)).toEqual({ verb: 'bash', payload: { exitCode: 0, output: 'ok' } })
  })
})
