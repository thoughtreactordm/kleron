import { describe, expect, it } from 'vitest'
import { renderMarkdown, renderWikiMarkdown, initMarkdown } from '../markdown'

describe('markdown fence lang attr', () => {
  describe('fallback (unhighlighted) mode — before initMarkdown()', () => {
    it('emits data-lang="markdown" inside .code-block-wrapper with .code-copy-btn for a fenced markdown block', () => {
      const html = renderMarkdown(
        'Text before\n\n```markdown\n# title\n\ncontent\n```\n\nText after'
      )
      expect(html).toContain('<div class="code-block-wrapper">')
      expect(html).toContain('code-copy-btn')
      expect(html).toContain('<pre data-lang="markdown">')
    })

    it('emits data-lang="md" for a fenced md block in renderMarkdown and renderWikiMarkdown', () => {
      const source = 'Text before\n\n```md\n# title\n\ncontent\n```\n\nText after'
      expect(renderMarkdown(source)).toContain('<pre data-lang="md">')
      expect(renderWikiMarkdown(source)).toContain('<pre data-lang="md">')
    })

    it('emits data-lang="markdown" for an uppercase MARKDOWN info string with extra attrs', () => {
      const source =
        'Text before\n\n```MARKDOWN title="draft"\n# title\n\ncontent\n```\n\nText after'
      expect(renderMarkdown(source)).toContain('<pre data-lang="markdown">')
      expect(renderWikiMarkdown(source)).toContain('<pre data-lang="markdown">')
    })

    it('emits data-lang="md" for a fenced md block in renderMarkdown with { chunk: true }', () => {
      const html = renderMarkdown('```md\n# title\n\ncontent\n```', { chunk: true })
      expect(html).toContain('<pre data-lang="md">')
    })

    it('keeps a message that is, or starts and ends with, an unlabelled fence as code', () => {
      expect(renderMarkdown('```\nnpm i\n```')).toContain('<pre')

      const html = renderMarkdown('```\nnpm i\n```\nThen run\n```\nnpm test\n```')
      expect(html.match(/<pre/g)).toHaveLength(2)
      expect(html).toContain('<p>Then run</p>')
    })

    it('unwraps a message wrapped whole in a markdown fence', () => {
      expect(renderMarkdown('```markdown\n# title\n```')).toContain('<h1>title</h1>')
    })

    it('emits data-lang="ts" and data-lang="bash" (not markdown/md) for fenced ts and bash blocks', () => {
      const html = renderMarkdown(
        [
          'Text before',
          '',
          '```ts',
          'const x = 1',
          '```',
          '',
          '```bash',
          'echo hi',
          '```',
          '',
          'Text after'
        ].join('\n')
      )
      expect(html).toContain('<pre data-lang="ts">')
      expect(html).toContain('<pre data-lang="bash">')
      expect(html).not.toContain('<pre data-lang="markdown">')
      expect(html).not.toContain('<pre data-lang="md">')
    })

    it('emits <pre> without any data-lang attribute for an unlabeled fence', () => {
      const html = renderMarkdown('Text before\n\n```\nplain text\n```\n\nText after')
      expect(html).toContain('<pre>')
      expect(html).not.toContain('data-lang')
    })
  })

  describe('highlighted (Shiki) mode — after initMarkdown()', () => {
    it('still emits data-lang="markdown" on <pre class="shiki ..."> in renderMarkdown and renderWikiMarkdown, preserving the source text', async () => {
      await initMarkdown()
      const source = 'Text before\n\n```markdown\n# title\n\ncontent\n```\n\nText after'
      const html = renderMarkdown(source)
      expect(html).toMatch(/<pre data-lang="markdown"[^>]*class="shiki/)
      expect(html).toContain('# title')
      expect(html).toContain('content')
      expect(renderWikiMarkdown(source)).toMatch(/<pre data-lang="markdown"[^>]*class="shiki/)
    })

    it('still emits data-lang="md" on <pre class="shiki ..."> in renderMarkdown and renderWikiMarkdown, preserving the source text', async () => {
      await initMarkdown()
      const source = 'Text before\n\n```md\n# title\n\ncontent\n```\n\nText after'
      const html = renderMarkdown(source)
      expect(html).toMatch(/<pre data-lang="md"[^>]*class="shiki/)
      expect(html).toContain('# title')
      expect(html).toContain('content')
      expect(renderWikiMarkdown(source)).toMatch(/<pre data-lang="md"[^>]*class="shiki/)
    })

    it('emits data-lang="ts" (not markdown/md) on <pre class="shiki ..."> for a fenced ts block, and no data-lang for an unlabeled fence', async () => {
      await initMarkdown()
      const html = renderMarkdown(
        [
          'Text before',
          '',
          '```ts',
          'const x = 1',
          '```',
          '',
          '```\nplain text\n```',
          '',
          'Text after'
        ].join('\n')
      )
      expect(html).toMatch(/<pre data-lang="ts"[^>]*class="shiki/)
      expect(html).not.toContain('data-lang="markdown"')
      expect(html).not.toContain('data-lang="md"')
      // The unlabeled fence renders without a data-lang attribute at all.
      expect(html).toMatch(/<pre class="shiki/)
    })
  })
})
