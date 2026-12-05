// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { adfToMarkdown, jiraWikiToMarkdown, type AdfNode } from '../adfToMarkdown'

function doc(...content: AdfNode[]): AdfNode {
  return { type: 'doc', content }
}

function p(...content: AdfNode[]): AdfNode {
  return { type: 'paragraph', content }
}

function t(text: string, marks?: AdfNode['marks']): AdfNode {
  return marks ? { type: 'text', text, marks } : { type: 'text', text }
}

describe('adfToMarkdown', () => {
  it('returns empty string for null, undefined, primitives, and malformed objects', () => {
    expect(adfToMarkdown(null)).toBe('')
    expect(adfToMarkdown(undefined)).toBe('')
    expect(adfToMarkdown(42)).toBe('')
    expect(adfToMarkdown(true)).toBe('')
    expect(adfToMarkdown([])).toBe('')
    expect(adfToMarkdown({})).toBe('')
    expect(adfToMarkdown({ type: 'doc', content: 'not-an-array' })).toBe('')
    expect(adfToMarkdown({ type: 'paragraph', content: [null, 123, { type: 'text' }] })).toBe('')
  })

  it('converts headings, paragraphs, rules, and hard breaks', () => {
    const input = doc(
      { type: 'heading', attrs: { level: 1 }, content: [t('Story Title')] },
      { type: 'heading', attrs: { level: 3 }, content: [t('Acceptance Criteria')] },
      { type: 'heading', attrs: { level: 9 }, content: [t('Clamped Heading')] },
      p(t('Line one'), { type: 'hardBreak' }, t('Line two')),
      { type: 'rule' }
    )

    expect(adfToMarkdown(input)).toBe(
      [
        '# Story Title',
        '',
        '### Acceptance Criteria',
        '',
        '###### Clamped Heading',
        '',
        'Line one  \nLine two',
        '',
        '---'
      ].join('\n')
    )
  })

  it('preserves literal newlines embedded inside ADF text runs as Markdown hard breaks', () => {
    const input = doc(p(t('First line\nSecond line', [{ type: 'strong' }])))
    expect(adfToMarkdown(input)).toBe('**First line**  \n**Second line**')
  })

  it('renders resolved mediaSingle images and captions via resolveMedia', () => {
    const input = doc({
      type: 'mediaSingle',
      content: [
        { type: 'media', attrs: { type: 'file', id: 'uuid-1', alt: 'wireframe.png' } },
        { type: 'caption', content: [t('Checkout flow')] }
      ]
    })
    const md = adfToMarkdown(input, {
      resolveMedia: (media) =>
        media.id === 'uuid-1' ? { src: 'data:image/png;base64,AAAA', alt: media.alt } : null
    })
    expect(md).toBe('![wireframe.png](data:image/png;base64,AAAA)\n*[Checkout flow]*')
  })

  it('applies inline text marks and preserves surrounding whitespace outside delimiters', () => {
    const input = doc(
      p(
        t('Normal '),
        t('bold ', [{ type: 'strong' }]),
        t('italic', [{ type: 'em' }]),
        t(' '),
        t('strike', [{ type: 'strike' }]),
        t(' '),
        t('bold-italic', [{ type: 'strong' }, { type: 'em' }]),
        t(' '),
        t('const x = 1', [{ type: 'code' }]),
        t(' '),
        t('has `tick`', [{ type: 'code' }]),
        t(' '),
        t('Docs', [{ type: 'link', attrs: { href: 'https://example.com/docs' } }]),
        t(' '),
        t('Bold Link', [
          { type: 'strong' },
          { type: 'link', attrs: { href: 'https://example.com/bold' } }
        ])
      )
    )

    expect(adfToMarkdown(input)).toBe(
      'Normal **bold** *italic* ~~strike~~ ***bold-italic*** `const x = 1` `` has `tick` `` [Docs](https://example.com/docs) [**Bold Link**](https://example.com/bold)'
    )
  })

  it('converts nested bullet and ordered lists with custom start order', () => {
    const input = doc(
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              p(t('Parent bullet')),
              {
                type: 'bulletList',
                content: [
                  { type: 'listItem', content: [p(t('Nested bullet A'))] },
                  { type: 'listItem', content: [p(t('Nested bullet B'))] }
                ]
              }
            ]
          },
          {
            type: 'listItem',
            content: [p(t('Second bullet'))]
          }
        ]
      },
      {
        type: 'orderedList',
        attrs: { order: 3 },
        content: [
          { type: 'listItem', content: [p(t('Third step'))] },
          {
            type: 'listItem',
            content: [
              p(t('Fourth step')),
              {
                type: 'orderedList',
                content: [{ type: 'listItem', content: [p(t('Sub-step'))] }]
              }
            ]
          }
        ]
      }
    )

    expect(adfToMarkdown(input)).toBe(
      [
        '- Parent bullet',
        '  - Nested bullet A',
        '  - Nested bullet B',
        '- Second bullet',
        '',
        '3. Third step',
        '4. Fourth step',
        '   1. Sub-step'
      ].join('\n')
    )
  })

  it('converts task lists including nested items', () => {
    const input = doc({
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { state: 'DONE' }, content: [t('Ship adapter')] },
        { type: 'taskItem', attrs: { state: 'TODO' }, content: [t('Write docs')] },
        {
          type: 'taskList',
          content: [{ type: 'taskItem', attrs: { state: 'DONE' }, content: [t('Nested task')] }]
        }
      ]
    })

    expect(adfToMarkdown(input)).toBe(
      ['- [x] Ship adapter', '- [ ] Write docs', '  - [x] Nested task'].join('\n')
    )
  })

  it('converts code blocks including embedded triple backticks', () => {
    const input = doc(
      {
        type: 'codeBlock',
        attrs: { language: 'typescript' },
        content: [t('const a = 1\nconst b = 2')]
      },
      {
        type: 'codeBlock',
        content: [t('```md\nhello\n```')]
      }
    )

    expect(adfToMarkdown(input)).toBe(
      [
        '```typescript',
        'const a = 1',
        'const b = 2',
        '```',
        '',
        '````',
        '```md',
        'hello',
        '```',
        '````'
      ].join('\n')
    )
  })

  it('converts blockquotes and panels', () => {
    const input = doc(
      {
        type: 'blockquote',
        content: [p(t('Quoted line 1')), p(t('Quoted line 2'))]
      },
      {
        type: 'panel',
        attrs: { panelType: 'warning' },
        content: [p(t('Do not run in prod.'))]
      },
      {
        type: 'panel',
        attrs: { panelType: 'info' },
        content: [p(t('First note')), p(t('Second note'))]
      }
    )

    expect(adfToMarkdown(input)).toBe(
      [
        '> Quoted line 1',
        '>',
        '> Quoted line 2',
        '',
        '> **Warning:** Do not run in prod.',
        '',
        '> **Info**',
        '>',
        '> First note',
        '>',
        '> Second note'
      ].join('\n')
    )
  })

  it('converts tables with escaped pipes and line breaks', () => {
    const input = doc({
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [
            { type: 'tableHeader', content: [p(t('Field'))] },
            { type: 'tableHeader', content: [p(t('Notes'))] }
          ]
        },
        {
          type: 'tableRow',
          content: [
            { type: 'tableCell', content: [p(t('A | B'))] },
            {
              type: 'tableCell',
              content: [p(t('Line 1'), { type: 'hardBreak' }, t('Line 2'))]
            }
          ]
        }
      ]
    })

    expect(adfToMarkdown(input)).toBe(
      ['| Field | Notes |', '| --- | --- |', '| A \\| B | Line 1<br>Line 2 |'].join('\n')
    )
  })

  it('converts mentions, inlineCards, status badges, and dates', () => {
    const input = doc(
      p(
        { type: 'mention', attrs: { text: '@Jane Doe' } },
        t(' check '),
        { type: 'inlineCard', attrs: { url: 'https://acme.atlassian.net/browse/PROJ-12' } },
        t(' '),
        {
          type: 'inlineCard',
          attrs: { url: 'https://example.com/spec', data: { name: 'Spec Doc' } }
        },
        t(' '),
        { type: 'status', attrs: { text: 'IN REVIEW' } },
        t(' due '),
        { type: 'date', attrs: { timestamp: '1764892800000' } }
      )
    )

    expect(adfToMarkdown(input)).toBe(
      '@Jane Doe check [https://acme.atlassian.net/browse/PROJ-12](https://acme.atlassian.net/browse/PROJ-12) [Spec Doc](https://example.com/spec) `IN REVIEW` due 2025-12-05'
    )
  })

  it('falls back to Jira Server/DC wiki-markup normalization for string descriptions', () => {
    const wiki = [
      'h1. Overview',
      'h3. Details',
      'Check [the spec|https://example.com/spec] and {{config.json}}.',
      '',
      '* Bullet one',
      '** Nested bullet',
      '# Ordered one',
      '## Nested ordered',
      '',
      '{code:ts}',
      'const x = 42',
      '{code}',
      '',
      '{quote}',
      'Customer asked for pagination.',
      '{quote}',
      '----'
    ].join('\r\n')

    const expected = [
      '# Overview',
      '### Details',
      'Check [the spec](https://example.com/spec) and `config.json`.',
      '',
      '- Bullet one',
      '  - Nested bullet',
      '1. Ordered one',
      '  1. Nested ordered',
      '',
      '```ts',
      'const x = 42',
      '```',
      '',
      '> Customer asked for pagination.',
      '---'
    ].join('\n')

    expect(adfToMarkdown(wiki)).toBe(expected)
    expect(jiraWikiToMarkdown(wiki)).toBe(expected)
  })
})
