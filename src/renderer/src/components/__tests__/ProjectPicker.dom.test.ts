import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import ProjectPicker from '@renderer/components/ProjectPicker.vue'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useGitStore } from '@renderer/stores/git'
import { useProjectPicker } from '@renderer/composables/useProjectPicker'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { Workspace } from '@shared/workspace'

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws-1',
    name: 'oscine',
    filePath: '/tmp/oscine/oscine.kleron-workspace.json',
    folders: [
      { id: 'f-1', path: '/tmp/oscine/oscine-web', name: 'oscine-web', available: true },
      { id: 'f-2', path: '/tmp/oscine/oscine-api', name: 'oscine-api', available: true }
    ],
    pmRootId: 'f-1',
    activeRepo: { kind: 'folder', folderId: 'f-1' },
    ...overrides
  }
}

describe('ProjectPicker', () => {
  let wrapper: VueWrapper | undefined
  let pinia: Pinia

  beforeEach(() => {
    stubWindowApi({
      gitBranchesForRoots: async () => ({}),
      taskListBindings: async () => [],
      spacesList: async () => []
    })
    pinia = createPinia()
    setActivePinia(pinia)
    useProjectPicker().isProjectPickerOpen.value = false
  })

  afterEach(() => {
    useProjectPicker().isProjectPickerOpen.value = false
    wrapper?.unmount()
    wrapper = undefined
    document.body.innerHTML = ''
  })

  async function mountPicker(): Promise<VueWrapper> {
    ;({ wrapper } = mountInApp(ProjectPicker, { pinia }))
    await settle()
    return wrapper
  }

  it('renders a raised Nuxt UI UButton capsule with workspace name and polish roles', async () => {
    useWorkspaceStore().workspace = makeWorkspace({
      folders: [{ id: 'f-1', path: '/tmp/oscine', name: 'oscine', available: true }],
      activeRepo: { kind: 'folder', folderId: 'f-1' }
    })

    const mounted = await mountPicker()
    const button = mounted.find('button')
    expect(button.exists()).toBe(true)
    const classes = button.classes()
    expect(classes).toContain('fx-control')
    expect(classes).toContain('fx-raised')
    expect(classes).toContain('fx-c-neutral')
    expect(classes).toContain('bg-default')
    expect(classes).toContain('dark:bg-elevated')
    expect(classes).toContain('h-8')

    const title = button.find('.type-item-title')
    expect(title.exists()).toBe(true)
    expect(title.text()).toBe('oscine')
  })

  it('shows the secondary folder badge only when activeFolderName differs from workspaceName', async () => {
    const workspaceStore = useWorkspaceStore()
    workspaceStore.workspace = makeWorkspace()

    const multi = await mountPicker()
    const badge = multi.find('.fx-chip')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('oscine-web')

    multi.unmount()
    wrapper = undefined
    document.body.innerHTML = ''

    workspaceStore.workspace = makeWorkspace({
      folders: [{ id: 'f-1', path: '/tmp/oscine', name: 'oscine', available: true }],
      activeRepo: { kind: 'folder', folderId: 'f-1' }
    })
    const single = await mountPicker()
    expect(single.find('.fx-chip').exists()).toBe(false)
  })

  it('renders the divider, monospace branch, and conditional dirty dot', async () => {
    const workspaceStore = useWorkspaceStore()
    const gitStore = useGitStore()
    workspaceStore.workspace = makeWorkspace()

    gitStore.branch = null
    gitStore.isDirty = true
    const noGit = await mountPicker()
    expect(noGit.find('.border-l').exists()).toBe(false)
    expect(noGit.find('.font-mono').exists()).toBe(false)
    expect(noGit.find('.bg-warning').exists()).toBe(false)

    gitStore.branch = '1-2-2/site-updates'
    gitStore.isDirty = false
    await settle()
    expect(noGit.find('.border-l').exists()).toBe(true)
    expect(noGit.find('.font-mono').text()).toBe('1-2-2/site-updates')
    expect(noGit.find('.bg-warning').exists()).toBe(false)

    gitStore.isDirty = true
    await settle()
    expect(noGit.find('.bg-warning').exists()).toBe(true)
  })

  it('keeps aria-label starting with the visible text and notes uncommitted changes', async () => {
    const workspaceStore = useWorkspaceStore()
    const gitStore = useGitStore()
    workspaceStore.workspace = makeWorkspace()
    gitStore.branch = '1-2-2/site-updates'
    gitStore.isDirty = true

    const mounted = await mountPicker()
    const label = mounted.find('button').attributes('aria-label')
    expect(label).toBe('oscine oscine-web 1-2-2/site-updates, uncommitted changes — project picker')

    gitStore.isDirty = false
    await settle()
    expect(mounted.find('button').attributes('aria-label')).toBe(
      'oscine oscine-web 1-2-2/site-updates — project picker'
    )
  })

  it('rotates the trailing chevron when isProjectPickerOpen toggles true', async () => {
    useWorkspaceStore().workspace = makeWorkspace()
    const mounted = await mountPicker()

    const chevron = (): ReturnType<VueWrapper['find']> =>
      mounted.find('button').find('.transition-transform')
    expect(chevron().exists()).toBe(true)
    expect(chevron().classes()).not.toContain('rotate-180')

    useProjectPicker().isProjectPickerOpen.value = true
    await settle()
    expect(chevron().classes()).toContain('rotate-180')
  })
})
