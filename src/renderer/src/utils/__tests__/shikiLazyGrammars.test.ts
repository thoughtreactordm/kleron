import { describe, expect, it } from 'vitest'
import { computed } from 'vue'
import { initMarkdown, renderMarkdown } from '../markdown'
import { grammarEpoch, highlightLanguageNow, loadShikiLanguage } from '../shiki'

// Grammars load on demand (spec-codebase-hardening C1): markdown renders a
// fence plain while its grammar loads, then re-renders highlighted.

describe('lazy Shiki grammars', () => {
  it(
    'renders a fence plain first, then highlighted once the grammar loads',
    { timeout: 60_000 },
    async () => {
      await initMarkdown()
      const html = computed(() => renderMarkdown('```rs\nfn main() {}\n```'))

      const before = html.value
      expect(before).toContain('language-text')
      const epoch = grammarEpoch.value

      // The render above started the load; wait for it.
      expect(await loadShikiLanguage('rust')).toBe('rust')
      expect(grammarEpoch.value).toBeGreaterThan(epoch)

      // The computed read grammarEpoch, so it re-runs with the grammar in place.
      expect(html.value).not.toBe(before)
      expect(html.value).toContain('language-rust')
    }
  )

  it('leaves languages Kleron has no grammar for plain, without loading anything', async () => {
    const epoch = grammarEpoch.value
    expect(highlightLanguageNow('brainfuck')).toBe('text')
    expect(highlightLanguageNow('')).toBe('text')
    expect(await loadShikiLanguage('brainfuck')).toBeNull()
    expect(grammarEpoch.value).toBe(epoch)
  })

  it('maps aliases onto one cached grammar', async () => {
    expect(await loadShikiLanguage('jsonc')).toBe('json')
    expect(highlightLanguageNow('json5')).toBe('json')
  })
})
