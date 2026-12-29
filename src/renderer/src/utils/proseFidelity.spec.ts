import { describe, expect, it } from 'vitest'
import { checkFidelity } from './proseFidelity'
import { splitFrontmatter } from './frontmatter'

const serializeProseBody = (raw: string): string => checkFidelity(raw).serializedBody

const IDENTICAL: Record<string, string> = {
  empty: '',
  headings: '# One\n\n## Two\n\n### Three\n\nBody text.\n',
  'nested lists': '- a\n  - b\n    - c\n- d\n\n1. one\n2. two\n',
  'code fence': '```ts\nconst x = 1\n```\n',
  'inline marks': 'Some *em*, **strong**, `code`, ~~gone~~ and [a link](https://x.dev).\n',
  'quote and rule': '> quoted\n\n---\n\nAfter.\n',
  'CRLF and trailing spaces': '# Title\r\n\r\nLine one   \r\n',
  frontmatter: '---\ntitle: Doc\ntags: [a, b]\n---\n\n# Doc\n\nText.\n',
  'task list': '- [ ] todo\n- [x] done\n  - [ ] nested\n'
}

// Rich blocks: each opens in WYSIWYG and writes back byte-identical.
const RICH_IDENTICAL: Record<string, string> = {
  table: '| a | b |\n| --- | --- |\n| 1 | *2* |\n',
  'aligned table': '| a | b | c | d |\n| :--- | :---: | ---: | --- |\n| 1 | 2 | 3 | 4 |\n',
  'header-only table': '| a |\n| --- |\n',
  'pipe in a cell': '| cmd |\n| --- |\n| `a \\| b` |\n| x \\| y |\n',
  callout: '> [!note] A title\n> Body with *em*.\n',
  'GitHub alert': '> [!WARNING]\n> Careful.\n',
  'empty callout': '> [!tip]\n',
  'folded callout with blocks': '> [!faq]- Why?\n> One.\n>\n> - a\n> - b\n\nAfter.\n',
  'inline math': 'Euler: $e^{i\\pi} + 1 = 0$, and $a_1 * b_2$.\n',
  'dollars that are not math': 'It costs $5 and $10, or US$6.\n',
  'block math': '$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$\n',
  'one-line block math': 'Before.\n\n$$a_b$$\n\nAfter.\n',
  mermaid: '```mermaid\ngraph TD\n  A-->B\n```\n'
}

const STYLE: Record<string, string> = {
  'star bullets': '* a\n* b\n',
  'plus bullets': '+ a\n+ b\n',
  'underscore emphasis': '_em_ and __strong__\n',
  'setext heading': 'Title\n=====\n\nText.\n',
  'indented code': 'Para.\n\n    code here\n',
  'star rule': 'a\n\n***\n\nb\n',
  autolink: 'See <https://x.dev>.\n',
  'bare URL': 'See https://x.dev for more.\n',
  'loose list': '- one\n\n- two\n',
  'paren ordered list': '1) one\n2) two\n',
  'compact table delimiters': '| a | b |\n|:--|--:|\n| 1 | 2 |\n',
  'ragged table row': '| a | b |\n| --- | --- |\n| 1 |\n',
  'table in a list item': '- item\n\n  | a |\n  | --- |\n  | 1 |\n',
  'callout in a list item': '- item\n\n  > [!note]\n  > inner\n'
}

const LOSS: Record<string, [string, string]> = {
  'HTML block': ['# T\n\n<div align="center">hi</div>\n', 'HTML block'],
  'HTML comment': ['Text.\n\n<!-- note -->\n', 'HTML block'],
  'inline HTML': ['Press <kbd>Ctrl</kbd>.\n', 'inline HTML'],
  footnote: ['Claim[^1].\n\n[^1]: Source.\n', 'footnote'],
  'reference link': ['See [docs][d].\n\n[d]: https://x.dev\n', 'reference link'],
  'HTML in a table cell': ['| a |\n| --- |\n| <br> |\n', 'inline HTML'],
  // The editor would write the escaped dollar back as live math.
  'escaped math': ['Not \\$x$ math.\n', 'math'],
  // Lazy continuation belongs to the quote in CommonMark, not to the callout.
  'lazy callout line': ['> [!note]\nlazy\n', "formatting the editor can't represent"]
}

describe('checkFidelity', () => {
  it.each(Object.entries(IDENTICAL))('%s → identical', (_name, raw) => {
    expect(checkFidelity(raw).kind).toBe('identical')
  })

  it.each(Object.entries(RICH_IDENTICAL))('%s → identical', (_name, raw) => {
    expect(checkFidelity(raw)).toMatchObject({ kind: 'identical', lost: [] })
  })

  it.each(Object.entries(STYLE))('%s → style-only', (_name, raw) => {
    expect(checkFidelity(raw)).toMatchObject({ kind: 'style', lost: [] })
  })

  it.each(Object.entries(LOSS))('%s → content loss', (_name, [raw, construct]) => {
    const report = checkFidelity(raw)
    expect(report.kind).toBe('loss')
    expect(report.lost).toContain(construct)
  })

  it('names every lost construct in a mixed file', () => {
    const raw = '<p>x</p>\n\nA[^n].\n\n[^n]: n\n\nPress <kbd>K</kbd>.\n'
    expect(checkFidelity(raw).lost).toEqual(
      expect.arrayContaining(['HTML block', 'footnote', 'inline HTML'])
    )
  })

  it('ignores frontmatter, which would otherwise parse as a rule and a heading', () => {
    const raw = '---\na: 1\n---\nBody.\n'
    expect(checkFidelity(raw)).toMatchObject({ kind: 'identical', serializedBody: 'Body.' })
  })
})

describe('house style', () => {
  it('writes - bullets, * emphasis, ATX headings and fenced code', () => {
    const raw = 'Title\n=====\n\n* _a_ __b__\n  + c\n\nPara.\n\n    code\n\n___\n'
    expect(serializeProseBody(raw)).toBe(
      '# Title\n\n- *a* **b**\n  - c\n\nPara.\n\n```\ncode\n```\n\n---'
    )
  })

  it('is stable: serializing house style returns it unchanged', () => {
    const once = serializeProseBody('* a\n\n_b_\n\nT\n-\n')
    expect(serializeProseBody(once)).toBe(once)
  })

  it.each(Object.entries({ ...RICH_IDENTICAL, ...STYLE }))('is stable for %s', (_name, raw) => {
    const once = serializeProseBody(raw)
    expect(serializeProseBody(once)).toBe(once)
  })

  it('writes table alignment as full delimiters', () => {
    expect(serializeProseBody('| a | b |\n|:-:|-:|\n| 1 | 2 |\n')).toBe(
      '| a | b |\n| :---: | ---: |\n| 1 | 2 |'
    )
  })
})

describe('splitFrontmatter', () => {
  it('round-trips exactly', () => {
    for (const raw of [
      '---\na: 1\n---\n\nBody',
      '\uFEFF---\r\na: 1\r\n---\r\nBody',
      '---\n---\nBody',
      'No frontmatter',
      '---\nunterminated'
    ]) {
      const { frontmatter, body } = splitFrontmatter(raw)
      expect(frontmatter + body).toBe(raw)
    }
  })

  it('keeps the blank lines after the block with the frontmatter', () => {
    expect(splitFrontmatter('---\na: 1\n---\n\n# H\n')).toEqual({
      frontmatter: '---\na: 1\n---\n\n',
      body: '# H\n'
    })
  })

  it('leaves a body-only doc untouched', () => {
    expect(splitFrontmatter('# H\n\n---\n')).toEqual({ frontmatter: '', body: '# H\n\n---\n' })
  })
})
