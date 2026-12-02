import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'
import {
  parseWikilinkAt,
  wikilinkPlugin,
  WIKILINK_STATE_CLASS,
  type WikilinkResolver
} from './markdownWikilink'
import { renderWikiMarkdown } from './markdown'

const md = new MarkdownIt().use(wikilinkPlugin)

describe('parseWikilinkAt', () => {
  it('parses a bare target', () => {
    expect(parseWikilinkAt('[[Home]]')).toEqual({ target: 'Home', raw: '[[Home]]' })
  })

  it('parses a heading anchor', () => {
    expect(parseWikilinkAt('[[Home#Setup]]')).toEqual({
      target: 'Home',
      heading: 'Setup',
      raw: '[[Home#Setup]]'
    })
  })

  it('parses an alias', () => {
    expect(parseWikilinkAt('[[Home|Start here]]')).toEqual({
      target: 'Home',
      alias: 'Start here',
      raw: '[[Home|Start here]]'
    })
  })

  it('parses heading + alias together', () => {
    expect(parseWikilinkAt('[[Home#Setup|Get started]]')).toEqual({
      target: 'Home',
      heading: 'Setup',
      alias: 'Get started',
      raw: '[[Home#Setup|Get started]]'
    })
  })

  it('returns null for non-wikilink text', () => {
    expect(parseWikilinkAt('just text [[Home]]')).toBeNull()
    expect(parseWikilinkAt('[[]]')).toBeNull()
  })
})

describe('wikilinkPlugin render', () => {
  it('renders a span with target/kind data attributes', () => {
    const html = md.renderInline('[[Home]]')
    expect(html).toContain('data-wikilink-target="Home"')
    expect(html).toContain('role="button"')
  })

  it('uses the alias as the visible label', () => {
    const html = md.renderInline('[[Home|Start here]]')
    expect(html).toContain('>Start here</span>')
    expect(html).toContain('data-wikilink-target="Home"')
  })

  it('emits the heading as a data attribute', () => {
    const html = md.renderInline('[[Home#Setup]]')
    expect(html).toContain('data-wikilink-heading="Setup"')
  })

  it('marks links unknown when no resolver is supplied', () => {
    const html = md.renderInline('[[Home]]')
    expect(html).toContain(WIKILINK_STATE_CLASS.unknown)
    expect(html).toContain('data-wikilink-kind="unknown"')
  })

  it('does not throw when a wikilink appears inside a markdown link label', () => {
    // parseLinkLabel scans labels in silent mode; a rule that matches without
    // advancing state.pos throws. Regression guard mirroring markdownFileRef.
    expect(() => md.render('[[[Home]]](Home)')).not.toThrow()
    expect(() => md.renderInline('[link [[Home]]](x)')).not.toThrow()
  })

  it('escapes HTML in targets and aliases', () => {
    const html = md.renderInline('[[a<b>c|<script>]]')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<b>')
  })
})

describe('renderWikiMarkdown', () => {
  const resolver: WikilinkResolver = (t) =>
    t === 'Home' ? 'wiki' : t === 'B1 Card' ? 'card' : 'broken'

  it('applies resolved-wiki styling', () => {
    const html = renderWikiMarkdown('[[Home]]', resolver)
    expect(html).toContain(WIKILINK_STATE_CLASS.wiki)
    expect(html).toContain('data-wikilink-kind="wiki"')
  })

  it('applies resolved-card styling', () => {
    const html = renderWikiMarkdown('[[B1 Card]]', resolver)
    expect(html).toContain(WIKILINK_STATE_CLASS.card)
    expect(html).toContain('data-wikilink-kind="card"')
  })

  it('applies broken styling for unresolved targets', () => {
    const html = renderWikiMarkdown('[[Nope]]', resolver)
    expect(html).toContain(WIKILINK_STATE_CLASS.broken)
    expect(html).toContain('data-wikilink-kind="broken"')
  })

  it('falls back to unknown when no resolver is passed', () => {
    const html = renderWikiMarkdown('[[Home]]')
    expect(html).toContain(WIKILINK_STATE_CLASS.unknown)
  })

  it('transforms Obsidian callouts into styled blocks', () => {
    const html = renderWikiMarkdown('> [!note] Heads up\n> body text', resolver)
    expect(html).toContain('wiki-callout')
    expect(html).toContain('wiki-callout--note')
    expect(html).toContain('Heads up')
    expect(html).not.toContain('[!note]')
  })

  it('does not blank on malformed input', () => {
    expect(() => renderWikiMarkdown('# ok\n[[Home]]', resolver)).not.toThrow()
  })
})
