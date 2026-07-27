import { completeAnyWord, type CompletionSource } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { buildCompletionSources, completionExtensions } from './completion'

const stubSource: CompletionSource = () => null

describe('buildCompletionSources', () => {
  it('includes the word source when word-based suggestions are on', () => {
    expect(buildCompletionSources({ wordBased: true, activateOnTyping: true })).toEqual([
      completeAnyWord
    ])
  })

  it('omits the word source when they are off', () => {
    expect(buildCompletionSources({ wordBased: false, activateOnTyping: true })).toEqual([])
  })

  it('puts contributed sources ahead of the word source', () => {
    expect(
      buildCompletionSources({
        wordBased: true,
        activateOnTyping: true,
        extraSources: [stubSource]
      })
    ).toEqual([stubSource, completeAnyWord])
  })
})

describe('completionExtensions', () => {
  /**
   * `languageDataAt('autocomplete')` reads the property off each collected
   * object, and that property is either *one* source or a list of literal
   * completions — so every source needs its own entry. Handing it an array of
   * source functions would silently register them as completion items.
   */
  function sourcesFor(config: Parameters<typeof completionExtensions>[0]): readonly unknown[] {
    const state = EditorState.create({
      doc: 'const hello = 1',
      extensions: completionExtensions(config)
    })
    return state.languageDataAt('autocomplete', state.doc.length)
  }

  it('registers each source as its own language-data entry', () => {
    expect(sourcesFor({ wordBased: true, activateOnTyping: true })).toEqual([completeAnyWord])
  })

  it('registers contributed sources in priority order', () => {
    expect(
      sourcesFor({ wordBased: true, activateOnTyping: true, extraSources: [stubSource] })
    ).toEqual([stubSource, completeAnyWord])
  })

  it('registers nothing when every source is disabled', () => {
    expect(sourcesFor({ wordBased: false, activateOnTyping: false })).toEqual([])
  })
})
