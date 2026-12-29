import { describe, expect, it } from 'vitest'
import { render as discordRender } from '../connectors/discord'
import { escapeText, formatText, splitProse } from '../connectors/render'

describe('escaping and clipping (§4)', () => {
  it('escapes every markdown character', () => {
    expect(escapeText('a*b_c~d`e|f>g#h-i[j]k(l)m\\n<o')).toBe(
      'a\\*b\\_c\\~d\\`e\\|f\\>g\\#h\\-i\\[j\\]k\\(l\\)m\\\\n\\<o'
    )
  })

  it('formatText keeps markdown and code but makes links and mentions inert', () => {
    expect(formatText('**Done** and *tidy*\n- one\n- two')).toBe(
      '**Done** and *tidy*\n- one\n- two'
    )
    expect(formatText('see [the PR](https://evil.example/x) now')).toBe(
      'see the PR (<https://evil.example/x>) now'
    )
    expect(formatText('[https://a.example](https://a.example)')).toBe('<https://a.example>')
    expect(formatText('@everyone <@123> <#456> <https://ok.example>')).toBe(
      '@\u200beveryone \\<@\u200b123> \\<#456> <https://ok.example>'
    )
    expect(
      formatText('https://npm.example/@nuxt/ui and [docs](https://npm.example/@nuxt/ui)')
    ).toBe('https://npm.example/@nuxt/ui and docs (<https://npm.example/@nuxt/ui>)')
    expect(formatText('`Array<@x>` and ```\n[a](b) <@1>\n```')).toBe(
      '`Array<@x>` and ```\n[a](b) <@1>\n```'
    )
  })

  it('an edit clears embeds as it clears buttons', () => {
    expect(discordRender({ title: 't', lines: [] }, null, true).embeds).toEqual([])
    expect(discordRender({ title: 't', lines: [] }, null, false).embeds).toBeUndefined()
  })
})

describe('splitProse (spec-familiar-squad U33)', () => {
  it('keeps a short reply whole, formatted', () => {
    expect(splitProse('Hi @everyone\n\nAll green.')).toEqual(['Hi @\u200beveryone\n\nAll green.'])
  })

  it('splits on paragraphs, never past the limit', () => {
    const blocks = splitProse('aaaa\n\nbbbb\n\ncccc', 10)
    expect(blocks).toEqual(['aaaa\n\nbbbb', 'cccc'])
  })

  it('keeps a code fence with blank lines in one block', () => {
    const text = 'Intro\n\n```ts\nconst a = 1\n\nconst b = 2\n```\n\nOutro'
    const blocks = splitProse(text, 40)
    expect(blocks).toEqual(['Intro', '```ts\nconst a = 1\n\nconst b = 2\n```', 'Outro'])
  })

  it('splits a paragraph too long for one block at its lines, then at the limit', () => {
    const blocks = splitProse(`${'a'.repeat(8)}\n${'b'.repeat(25)}`, 10)
    expect(blocks.every((b) => b.length <= 10)).toBe(true)
    expect(blocks.join('').replace(/\n/g, '')).toBe('a'.repeat(8) + 'b'.repeat(25))
  })
})
