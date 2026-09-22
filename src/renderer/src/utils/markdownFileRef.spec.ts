import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'
import { fileRefPlugin } from './markdownFileRef'

const md = new MarkdownIt().use(fileRefPlugin)

describe('fileRefPlugin', () => {
  it('preserves line numbers on bare and code file references', () => {
    expect(md.renderInline('src/app.ts:42')).toContain('data-line="42"')
    expect(md.renderInline('`src/app.ts:42`')).toContain('data-line="42"')
  })

  it('does not throw when a file path appears inside a markdown link label', () => {
    // GPT/Codex emit [label](path) links whose labels contain file paths. The
    // link rule scans the label via parseLinkLabel -> skipToken, which calls
    // every inline rule in silent mode and throws "inline rule didn't increment
    // state.pos" if a rule reports a match without advancing pos. Regression
    // guard: rendering these must not throw (previously blanked the bubble).
    expect(() => md.render('[src/app.ts](src/app.ts)')).not.toThrow()
    expect(() => md.render('See [the file src/foo/bar.ts:10](src/foo/bar.ts)')).not.toThrow()
    expect(() => md.renderInline('[src/app.ts:42](src/app.ts:42)')).not.toThrow()
  })

  it('does not double-wrap badges when a file-ref link label is itself a path', () => {
    // link_open emits the badge for the whole link; the label must not get a
    // second nested badge from the bare-path inline rule or code_inline override.
    const bare = md.renderInline('[src/app.ts](src/app.ts)')
    expect(bare.match(/chat-file-ref/g)?.length).toBe(1)

    const code = md.renderInline('[`src/app.ts`](src/app.ts)')
    expect(code.match(/chat-file-ref/g)?.length).toBe(1)
  })

  it('transforms file:// URIs with URL-encoding into chat-file-ref elements', () => {
    const rendered = md.renderInline(
      '[session.ts](file:///C:/Users/steph/Documents/Software%20Dev/Workspace/kleron/src/session.ts)'
    )
    expect(rendered).toContain('class="chat-file-ref"')
    expect(rendered).toContain(
      'data-path="C:/Users/steph/Documents/Software Dev/Workspace/kleron/src/session.ts"'
    )
    expect(rendered).toContain('session.ts')
    // Must not be split into raw text or have multiple broken refs
    expect(rendered.match(/chat-file-ref/g)?.length).toBe(1)
  })

  it('supports Windows drive letter paths in markdown links', () => {
    const rendered = md.renderInline('[app.ts](C:/project/src/app.ts)')
    expect(rendered).toContain('class="chat-file-ref"')
    expect(rendered).toContain('data-path="C:/project/src/app.ts"')
  })

  it('does not split URL-encoded paths in prose into bare file refs', () => {
    const text = 'Check https://example.com/dir%20name/src/test.ts for info'
    const rendered = md.renderInline(text)
    // The bare path rule must not have stolen /src/test.ts out of the URL
    expect(rendered).not.toContain('chat-file-ref')
  })

  it('correctly closes standard web links following file-ref links across blocks without unclosed <a> tags', () => {
    const text = `
- Item 1 with [file.ts](src/file.ts)
- Item 2 with [\`f4fcd74c\`](https://github.com/org/repo/commit/f4fcd74c)

Following paragraph
`
    const rendered = md.render(text)
    expect(rendered).toContain(
      '<a href="https://github.com/org/repo/commit/f4fcd74c"><code>f4fcd74c</code></a>'
    )
    expect(rendered).not.toContain(
      '<a href="https://github.com/org/repo/commit/f4fcd74c"><code>f4fcd74c</code></span>'
    )
    const openA = (rendered.match(/<a\b/g) || []).length
    const closeA = (rendered.match(/<\/a>/g) || []).length
    expect(openA).toBe(closeA)
    const openSpan = (rendered.match(/<span\b/g) || []).length
    const closeSpan = (rendered.match(/<\/span>/g) || []).length
    expect(openSpan).toBe(closeSpan)
  })
})
