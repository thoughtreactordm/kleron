import { describe, expect, it } from 'vitest'
import { renderFamiliarMarkdown } from './markdown'
import {
  codeObjectRef,
  findObjectRefs,
  parseKleronHref,
  type ObjectRefEnv,
  type ObjectRefIndex
} from './markdownObjectRef'

const ARTIFACT = '01m66xq0v7g3k2y8h4b5c6d7e8-release-notes'
const TASK = '01M66WMHA2HFK7SK01QRZEE148'

const index: ObjectRefIndex = {
  tags: ['WS31', 'WA'],
  cards: new Map([
    ['WS31-12', { taskId: TASK, title: 'Object references' }],
    [TASK, { taskId: TASK, title: 'Object references' }]
  ]),
  artifacts: new Map([[ARTIFACT, 'Release notes']])
}
const env: ObjectRefEnv = { objectRefs: index, runId: 'run-1' }

/** Every chip's kind and target, in order. */
function chips(html: string): Array<[string, string]> {
  return [...html.matchAll(/data-ref-kind="([a-z]+)" data-ref-target="([^"]*)"/g)].map((m) => [
    m[1],
    m[2]
  ])
}

const render = (text: string, e: ObjectRefEnv = env): string => renderFamiliarMarkdown(text, e)

describe('object references in Familiar text', () => {
  it('shows six chips for a file, a doc, a card, an artifact, a delegate job and a tool', () => {
    const html = render(
      `I changed src/renderer/src/utils/markdown.ts per [[spec-familiar-sidekick]] for WS31-12, ` +
        `wrote ${ARTIFACT}, asked dlg-3 for a digest and read it with \`kleron_kanban_get_card\`.`
    )
    expect(chips(html)).toEqual([
      ['file', 'src/renderer/src/utils/markdown.ts'],
      ['doc', 'spec-familiar-sidekick'],
      ['card', 'WS31-12'],
      ['artifact', ARTIFACT],
      ['delegate', 'dlg-3'],
      ['tool', 'kleron_kanban_get_card']
    ])
    // A known artifact shows its title; the others show what was written.
    expect(html).toContain('Release notes</span></span>')
  })

  it('leaves look-alikes as text', () => {
    for (const text of ['UTF-8 and COVID-19', 'WS99-1 is not on this board', 'iso-8859-1']) {
      expect(chips(render(text))).toEqual([])
    }
    // Without the board's tags, no static id matches at all.
    expect(chips(render('WS31-12', {}))).toEqual([])
  })

  it('only matches ids standing on their own', () => {
    expect(chips(render('see docs/WS31-12.md'))).toEqual([['file', 'docs/WS31-12.md']])
    expect(chips(render('xWS31-12 and WS31-12x and WS31-12-old'))).toEqual([])
    expect(chips(render('Done with WS31-12.'))).toEqual([['card', 'WS31-12']])
  })

  it('matches a delegate job id with or without the boot marker', () => {
    expect(chips(render('asked dlg-k3f9-12, then dlg-0042-1.'))).toEqual([
      ['delegate', 'dlg-k3f9-12'],
      ['delegate', 'dlg-0042-1']
    ])
    expect(chips(render('dlg-3 is from an older chat'))).toEqual([['delegate', 'dlg-3']])
    expect(chips(render('dlg-k3f9 and dlg-k3f9-x and dlg-toolong-1'))).toEqual([])
  })

  it('needs an artifact or task id the store knows', () => {
    expect(chips(render(`${TASK} and 01m66xq0v7g3k2y8h4b5c6d7e8-other`))).toEqual([['card', TASK]])
  })

  it('matches MCP tools in prose and built-in tools only in backticks', () => {
    expect(chips(render('used mcp__nuxt-ui-remote__get-component'))).toEqual([
      ['tool', 'mcp__nuxt-ui-remote__get-component']
    ])
    expect(chips(render('Read the spec, then `Read` it again'))).toEqual([['tool', 'Read']])
    // Tools explain themselves on hover and open nothing.
    expect(render('`Bash`')).not.toContain('role="button"')
  })

  it('renders kleron:// links as chips around their labels, never as anchors', () => {
    const html = render(
      '[the plan](kleron://doc/spec-familiar) · [this card](kleron://card/WS31-12) · ' +
        '[run](kleron://run/r1) · [your ask](kleron://request/q1) · [job](kleron://delegate/dlg-9) · ' +
        `[notes](kleron://artifact/${ARTIFACT}) · [file](kleron://file/src/a%20b.ts:7)`
    )
    expect(html).not.toContain('<a ')
    expect(chips(html)).toEqual([
      ['doc', 'spec-familiar'],
      ['card', 'WS31-12'],
      ['run', 'r1'],
      ['request', 'q1'],
      ['delegate', 'dlg-9'],
      ['artifact', ARTIFACT],
      ['file', 'src/a b.ts']
    ])
    expect(html).toContain('data-line="7"')
    expect(html).toContain('the plan</span></span>')
  })

  it("doesn't chip a link's label twice", () => {
    expect(chips(render('[WS31-12](kleron://card/WS31-12)'))).toHaveLength(1)
    expect(chips(render('[src/app.ts](src/app.ts)'))).toHaveLength(1)
  })

  it('opens a delegate job only when it knows the run', () => {
    expect(render('dlg-3')).toContain('role="button"')
    expect(render('dlg-3', { objectRefs: index })).not.toContain('role="button"')
  })

  it('leaves web links alone', () => {
    const html = render('https://github.com/acme/repo/blob/main/src/app.ts and WS31-12')
    expect(html).toContain('<a href="https://github.com/acme/repo/blob/main/src/app.ts"')
    expect(chips(html)).toEqual([['card', 'WS31-12']])
  })

  it('keeps file chips on the chat file-ref hooks for the preview', () => {
    const html = render('`src/app.ts:42`')
    expect(html).toContain('chat-file-ref')
    expect(html).toContain('data-path="src/app.ts" data-line="42"')
  })
})

describe('detectors', () => {
  it('finds refs with their offsets', () => {
    expect(findObjectRefs('fix WS31-12 now', index)).toEqual([
      { start: 4, end: 11, ref: { kind: 'card', target: 'WS31-12' } }
    ])
  })

  it('reads a whole code span or nothing', () => {
    expect(codeObjectRef('kleron_wiki_read')).toEqual({ kind: 'tool', target: 'kleron_wiki_read' })
    expect(codeObjectRef('WS31-12', index)).toEqual({ kind: 'card', target: 'WS31-12' })
    expect(codeObjectRef('npm run WS31-12', index)).toBeNull()
    expect(codeObjectRef('Readme')).toBeNull()
  })

  it('parses kleron:// links', () => {
    expect(parseKleronHref('kleron://file/src/a.ts#L9')).toEqual({
      kind: 'file',
      target: 'src/a.ts',
      line: 9
    })
    expect(parseKleronHref('kleron://card/WS31-12')).toEqual({ kind: 'card', target: 'WS31-12' })
    expect(parseKleronHref('kleron://tool/Read')).toBeNull()
    expect(parseKleronHref('kleron://doc/')).toBeNull()
    expect(parseKleronHref('https://example.com')).toBeNull()
  })
})
