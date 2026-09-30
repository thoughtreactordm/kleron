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

  it('keeps the root slash of a POSIX file:// URI', () => {
    const rendered = md.renderInline('[a.md](file:///home/me/my%20docs/a.md)')
    expect(rendered).toContain('data-path="/home/me/my docs/a.md"')
  })

  it('reads a file:// URI with a host as a UNC path', () => {
    const rendered = md.renderInline('[a.md](file://server/share/a.md)')
    expect(rendered).toContain('data-path="//server/share/a.md"')
  })

  it('treats a bare file name with a line suffix as a file, not a URL scheme', () => {
    const rendered = md.renderInline('[AGENTS.md:10](AGENTS.md:10)')
    expect(rendered).toContain('class="chat-file-ref" data-path="AGENTS.md" data-line="10"')
    expect(rendered).not.toContain('href=')
  })

  it('keeps spaces in a link path instead of %20', () => {
    expect(md.renderInline('[a](<C:/My Dev/app/a.md>)')).toContain('data-path="C:/My Dev/app/a.md"')
    expect(md.renderInline('[b](<docs/my plans/b.md>)')).toContain('data-path="docs/my plans/b.md"')
  })

  it('reads a backslash Windows path as a file, not a web link', () => {
    const rendered = md.renderInline('[a](<c:\\My Dev\\app\\a.md>)')
    expect(rendered).toContain('data-path="c:\\My Dev\\app\\a.md"')
    expect(rendered).not.toContain('href=')
  })

  it('leaves web links encoded as markdown-it wrote them', () => {
    expect(md.renderInline('[w](https://example.com/a b)')).not.toContain('chat-file-ref')
    expect(md.renderInline('[w](<https://example.com/a b.md>)')).toContain(
      'href="https://example.com/a%20b.md"'
    )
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

  describe('with linkify on, as in chat', () => {
    const chatMd = new MarkdownIt({ linkify: true }).use(fileRefPlugin)

    it('renders a bare file name whose extension is also a domain as a file ref', () => {
      // linkify reads `.md`, `.sh`, `.py` and `.rs` as country domains and turns
      // AGENTS.md into http://AGENTS.md, which opened in the browser.
      for (const name of ['AGENTS.md', 'setup.sh', 'main.py', 'lib.rs']) {
        const rendered = chatMd.renderInline(`the rule in ${name} applies`)
        expect(rendered).toContain(`class="chat-file-ref" data-path="${name}"`)
        expect(rendered).not.toContain('href=')
      }
    })

    it('keeps a web link whose label is a file name as a web link', () => {
      const rendered = chatMd.renderInline('[AGENTS.md](https://example.com)')
      expect(rendered).toContain('href="https://example.com"')
      expect(rendered).not.toContain('data-path="https://example.com"')
    })

    it('keeps real web links as links', () => {
      expect(chatMd.renderInline('see https://AGENTS.md')).toContain('href="https://AGENTS.md"')
      expect(chatMd.renderInline('see www.example.md')).toContain('href="http://www.example.md"')
      expect(chatMd.renderInline('see example.com')).toContain('href="http://example.com"')
    })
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

  it('does not backtrack exponentially on long slash tokens without extensions', () => {
    const token = 'ab/'.repeat(40) + 'ab'
    const start = performance.now()
    const rendered = md.renderInline(token)
    const elapsed = performance.now() - start

    expect(elapsed).toBeLessThan(50)
    expect(rendered).not.toContain('chat-file-ref')
  })

  it('renders valid file paths as file-ref pills', () => {
    const foo = md.renderInline('src/main/foo.ts')
    expect(foo).toContain('class="chat-file-ref"')
    expect(foo).toContain('data-path="src/main/foo.ts"')

    const vue = md.renderInline('src/a/b.vue:12')
    expect(vue).toContain('class="chat-file-ref"')
    expect(vue).toContain('data-path="src/a/b.vue"')
    expect(vue).toContain('data-line="12"')

    const mdRef = md.renderInline('./x/y.md')
    expect(mdRef).toContain('class="chat-file-ref"')
    expect(mdRef).toContain('data-path="./x/y.md"')

    const win = md.renderInline('C:\\a\\b.ts')
    expect(win).toContain('class="chat-file-ref"')
    expect(win).toContain('data-path="C:\\a\\b.ts"')
  })
})
