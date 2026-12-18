import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness } from './_harness'
import { useAppStore } from '../app'
import { useWikiStore } from '../wiki'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'

// Q1 (spec-0-30-0-qol-and-fixes): wiki recents never bleed between spaces.
// Every read and write names its own project, so a late open callback or a
// visit to another space's doc can't land under the shown space's key.

const A = { path: '/projects/a', name: 'a' }
const B = { path: '/projects/b', name: 'b' }
const ID_A = `space:${A.path}`
const ID_B = `space:${B.path}`

describe('wiki recents across spaces', () => {
  let storage: Map<string, string>

  /** Show a space and give the app store its project, as `present()` does. */
  function show(id: string, project: typeof A): void {
    shownSpaceId.value = id
    useAppStore().currentProject = project
  }

  beforeEach(() => {
    storage = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k)
    })
    setupHarness()
    storage.set(`kleron-wiki-recents:${A.path}`, JSON.stringify(['a-doc']))
    storage.set(`kleron-wiki-recents:${B.path}`, JSON.stringify(['b-doc']))
  })

  afterEach(() => {
    shownSpaceId.value = null
    vi.unstubAllGlobals()
  })

  it("loads an opening space's recents into its own slot even after another space is shown", async () => {
    // The store exists before any space opens (boot), so only the open
    // callbacks can fill each space's recents.
    const wiki = useWikiStore()
    show(ID_A, A)
    show(ID_B, B)
    await useProjectLifecycle().emitOpen(B, ID_B)
    // A's open callback arrives late, after B is already shown.
    await useProjectLifecycle().emitOpen(A, ID_A)

    expect(wiki.recents).toEqual(['b-doc'])
    show(ID_A, A)
    expect(wiki.recents).toEqual(['a-doc'])
  })

  it("switching spaces shows the other space's recents immediately", async () => {
    show(ID_A, A)
    const wiki = useWikiStore()
    await useProjectLifecycle().emitOpen(A, ID_A)
    show(ID_B, B)
    await useProjectLifecycle().emitOpen(B, ID_B)

    show(ID_A, A)
    expect(wiki.recents).toEqual(['a-doc'])
    show(ID_B, B)
    expect(wiki.recents).toEqual(['b-doc'])
  })

  it("records a visit to A's doc under A while B is shown", async () => {
    show(ID_A, A)
    const wiki = useWikiStore()
    await useProjectLifecycle().emitOpen(A, ID_A)
    show(ID_B, B)
    await useProjectLifecycle().emitOpen(B, ID_B)

    wiki.recordVisit(`${A.path}/.kleron/wiki/late-a.md`)

    expect(wiki.recents).toEqual(['b-doc'])
    expect(JSON.parse(storage.get(`kleron-wiki-recents:${B.path}`)!)).toEqual(['b-doc'])
    expect(JSON.parse(storage.get(`kleron-wiki-recents:${A.path}`)!)).toEqual(['late-a', 'a-doc'])
    show(ID_A, A)
    expect(wiki.recents).toEqual(['late-a', 'a-doc'])
  })

  it("updates a project's stored list when no live space shows it", () => {
    show(ID_B, B)
    const wiki = useWikiStore()
    wiki.recordVisit('/projects/c/.kleron/wiki/c-doc.md')

    expect(wiki.recents).toEqual(['b-doc'])
    expect(JSON.parse(storage.get('kleron-wiki-recents:/projects/c')!)).toEqual(['c-doc'])
  })
})
