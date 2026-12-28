// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'
import { findGroups, findQuery, replaceExpanded } from '@renderer/composables/useFindInFiles'
import FindInFilesPane from '../FindInFilesPane.vue'

describe('FindInFilesPane replace all', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi()
    replaceExpanded.value = true
    findQuery.value = 'foo'
  })
  afterEach(() => {
    wrapper.unmount()
    findGroups.value = []
    findQuery.value = ''
    replaceExpanded.value = false
  })

  async function enterInReplace(): Promise<Element | null> {
    wrapper = mountInApp(FindInFilesPane).wrapper
    await settle()
    press('Enter', {}, document.querySelector('[aria-label="Replace in files"]'))
    await settle()
    return document.querySelector('[role="dialog"]')
  }

  it('does not ask for confirmation when there is nothing to replace', async () => {
    expect(await enterInReplace()).toBeNull()
  })

  it('asks for confirmation when there are results', async () => {
    const file = { rootId: 'r1', rootPath: '/repo', file: 'a.ts', absPath: '/repo/a.ts' }
    const match = { ...file, line: 1, column: 1, preview: 'foo', ranges: [{ start: 0, end: 3 }] }
    findGroups.value = [{ ...file, key: file.absPath, matches: [match] }]
    expect(await enterInReplace()).not.toBeNull()
  })
})
