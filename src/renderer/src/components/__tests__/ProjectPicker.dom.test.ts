import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import UTooltip from '@nuxt/ui/components/Tooltip.vue'
import ProjectPicker from '@renderer/components/ProjectPicker.vue'
import { resetRepoSwitcherCache } from '@renderer/components/picker/RepoSwitcher.vue'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useGitStore } from '@renderer/stores/git'
import { useProjectPicker } from '@renderer/composables/useProjectPicker'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { atHub } from '@renderer/composables/hubState'
import { clearSpaceFade } from '@renderer/composables/spaceVeil'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { KanbanCard } from '@shared/kanban'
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
    clearSpaceFade()
    resetRepoSwitcherCache()
    shownSpaceId.value = null
    atHub.value = true
    useProjectPicker().isProjectPickerOpen.value = false
    wrapper?.unmount()
    wrapper = undefined
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.restoreAllMocks()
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

  it('keeps a fixed width across long and short names and exposes the full name in a tooltip', async () => {
    const workspaceStore = useWorkspaceStore()
    const gitStore = useGitStore()
    const longName = 'my-very-long-workspace-name-that-must-truncate-cleanly'
    workspaceStore.workspace = makeWorkspace({
      name: longName,
      folders: [{ id: 'f-1', path: '/tmp/long', name: longName, available: true }],
      activeRepo: { kind: 'folder', folderId: 'f-1' }
    })
    gitStore.branch = 'ws69/navigator-and-space-fade'

    const mounted = await mountPicker()
    const button = mounted.find('button')
    expect(button.classes()).toContain('w-[min(24rem,42vw)]')
    expect(button.find('.justify-center').exists()).toBe(true)
    expect(button.find('.type-item-title').classes()).toContain('truncate')

    const tooltip = mounted.findComponent(UTooltip)
    expect(tooltip.exists()).toBe(true)
    expect(tooltip.props('text')).toBe(`${longName} · ws69/navigator-and-space-fade`)
    expect(tooltip.props('disabled')).toBe(false)

    // Opening the popover suppresses the tooltip so it doesn't sit over the sheet.
    useProjectPicker().isProjectPickerOpen.value = true
    await settle()
    expect(tooltip.props('disabled')).toBe(true)
    useProjectPicker().isProjectPickerOpen.value = false

    // Switching to a short name with no branch keeps the exact same width class.
    workspaceStore.workspace = makeWorkspace({
      name: 'app',
      folders: [{ id: 'f-1', path: '/tmp/app', name: 'app', available: true }],
      activeRepo: { kind: 'folder', folderId: 'f-1' }
    })
    gitStore.branch = null
    await settle()
    expect(mounted.find('button').classes()).toContain('w-[min(24rem,42vw)]')
    expect(tooltip.props('text')).toBe('app')
  })

  it('rolls settled pill content vertically on warm switches and swaps in place under reduced motion', async () => {
    let reduced = false
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: reduced,
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false
        }) as MediaQueryList
    )

    atHub.value = false
    shownSpaceId.value = 'space:a'
    const workspaceStore = useWorkspaceStore()
    const gitStore = useGitStore()
    workspaceStore.workspace = makeWorkspace({
      name: 'alpha',
      folders: [{ id: 'f-1', path: '/tmp/alpha', name: 'alpha', available: true }]
    })
    gitStore.branch = 'alpha-branch'

    const mounted = await mountPicker()
    const rowEl = (): Element | null => mounted.find('button .justify-center').element
    const initialEl = rowEl()
    expect(mounted.find('.type-item-title').text()).toBe('alpha')
    expect(mounted.find('.font-mono').text()).toBe('alpha-branch')

    // While waiting on git status during a switch, hold the outgoing snapshot
    // intact so the old branch never shows under the new project's name.
    gitStore.branch = null
    gitStore.branchPending = true
    shownSpaceId.value = 'space:b'
    workspaceStore.workspace = makeWorkspace({
      name: 'beta',
      folders: [
        { id: 'f-1', path: '/tmp/beta', name: 'beta', available: true },
        { id: 'f-2', path: '/tmp/beta-site', name: 'beta-site', available: true }
      ],
      activeRepo: { kind: 'folder', folderId: 'f-2' }
    })
    await nextTick()
    expect(mounted.find('.type-item-title').text()).toBe('alpha')
    expect(mounted.find('.font-mono').text()).toBe('alpha-branch')
    expect(rowEl()).toBe(initialEl)

    // Once the incoming branch settles, a new row mounts inside the Transition
    // to roll in vertically with the full workspace, folder badge, and branch.
    gitStore.branch = 'main'
    gitStore.branchPending = false
    await nextTick()
    const rolledEl = rowEl()
    expect(rolledEl).not.toBe(initialEl)
    const transition = mounted.findComponent({ name: 'Transition' })
    expect(transition.props('enterActiveClass')).toContain('transition-[opacity,translate]')
    expect(transition.props('leaveActiveClass')).toContain('transition-[opacity,translate]')
    expect(mounted.find('.type-item-title').text()).toBe('beta')
    expect(mounted.find('.fx-chip').text()).toBe('beta-site')
    expect(mounted.find('.font-mono').text()).toBe('main')

    // Under prefers-reduced-motion: reduce, the row updates in place without rolling.
    reduced = true
    shownSpaceId.value = 'space:a'
    workspaceStore.workspace = makeWorkspace({
      name: 'alpha',
      folders: [{ id: 'f-1', path: '/tmp/alpha', name: 'alpha', available: true }]
    })
    gitStore.branch = 'alpha-branch'
    await nextTick()
    expect(rowEl()).toBe(rolledEl)
    expect(mounted.find('.type-item-title').text()).toBe('alpha')
  })

  it('keeps the open navigator on its row while cards change in the background (WS69-4)', async () => {
    useWorkspaceStore().workspace = makeWorkspace()
    const git = useGitStore()
    git.branch = 'main'
    git.branches = { ...git.branches, local: ['main', 'one', 'two', 'three'] }
    const kanban = useKanbanStore()
    const board = (title: string): void => {
      kanban.snapshot = {
        board: { version: 1, columns: [] },
        cards: [{ taskId: 'c1', title } as KanbanCard],
        checks: { status: 'missing' }
      }
    }
    board('before')
    await mountPicker()
    useProjectPicker().isProjectPickerOpen.value = true
    await settle(10)

    const input = document.body.querySelector<HTMLInputElement>('input[placeholder*="Switch"]')!
    input.focus()
    for (let i = 0; i < 4; i++) {
      press('ArrowDown', {}, input)
      await settle()
    }
    const highlighted = (): string | null | undefined =>
      document.body.querySelector('[role="option"][data-highlighted]')?.textContent
    const row = highlighted()
    expect(row).toBeTruthy()
    expect(row).not.toContain('oscine-web')

    board('after')
    git.branches = { ...git.branches, local: [...git.branches.local] }
    await new Promise((r) => setTimeout(r, 300))
    await settle()
    expect(highlighted()).toBe(row)
  })

  it('hydrates folder git labels and worktree bindings on open without fading or flashing', async () => {
    useWorkspaceStore().workspace = makeWorkspace()
    const git = useGitStore()
    git.branch = 'main'
    git.isDirty = false
    git.branches = { ...git.branches, local: ['main', 'feature'] }
    useWorktreesStore().worktrees = [
      {
        id: 'wt-1',
        path: '/tmp/oscine/oscine-web/.worktrees/wt-1',
        branch: 'ws69/fix',
        status: 'done',
        agentLabel: 'claude',
        terminalId: 'term-1',
        createdAt: '2026-12-28T00:00:00.000Z'
      }
    ]
    useKanbanStore().snapshot = {
      board: { version: 1, columns: [] },
      cards: [{ taskId: 'c1', title: 'Stop flash', workstreamId: 'WS69' } as KanbanCard],
      checks: { status: 'missing' }
    }

    let resolveGit!: (value: Record<string, { branch: string | null; dirty: boolean }>) => void
    let resolveBindings!: (
      value: Array<{ taskId: string; worktreeId: string; worktreePath: string; branch: string }>
    ) => void
    stubWindowApi({
      gitBranchesForRoots: () => new Promise((resolve) => (resolveGit = resolve)),
      taskListBindings: () => new Promise((resolve) => (resolveBindings = resolve)),
      spacesList: async () => []
    })

    await mountPicker()
    useProjectPicker().isProjectPickerOpen.value = true
    await settle()

    const viewport = (): HTMLElement | null =>
      document.body.querySelector<HTMLElement>('[data-slot="viewport"]')
    expect(viewport()?.className).not.toContain('opacity-20')

    // First open: active folder already seeded from gitStore; secondary folder and bindings resolve.
    resolveGit({
      '/tmp/oscine/oscine-web': { branch: 'main', dirty: false },
      '/tmp/oscine/oscine-api': { branch: 'dev', dirty: true }
    })
    resolveBindings([
      {
        taskId: 'c1',
        worktreeId: 'wt-1',
        worktreePath: '/tmp/oscine/oscine-web/.worktrees/wt-1',
        branch: 'ws69/fix'
      }
    ])
    await settle()

    expect(viewport()?.className).not.toContain('opacity-20')
    expect(viewport()?.textContent).toContain('dev')
    expect(viewport()?.textContent).toContain('WS69')
    expect(viewport()?.querySelector('[aria-label="Uncommitted changes"]')).toBeTruthy()

    // Close and reopen while IPC is still pending: cached labels and badges render immediately.
    useProjectPicker().isProjectPickerOpen.value = false
    await settle()
    useProjectPicker().isProjectPickerOpen.value = true
    await settle()

    expect(viewport()?.textContent).toContain('dev')
    expect(viewport()?.textContent).toContain('WS69')
    expect(viewport()?.querySelector('[aria-label="Uncommitted changes"]')).toBeTruthy()

    // Resolving with a dirty-flag change updates in place without fading the list.
    resolveGit({
      '/tmp/oscine/oscine-web': { branch: 'main', dirty: true },
      '/tmp/oscine/oscine-api': { branch: 'dev', dirty: false }
    })
    resolveBindings([
      {
        taskId: 'c1',
        worktreeId: 'wt-1',
        worktreePath: '/tmp/oscine/oscine-web/.worktrees/wt-1',
        branch: 'ws69/fix'
      }
    ])
    await settle()
    expect(viewport()?.className).not.toContain('opacity-20')

    // Searching by the bound workstream still matches the worktree.
    const input = document.body.querySelector<HTMLInputElement>('input[placeholder*="Switch"]')!
    input.value = 'WS69'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(10)
    expect(viewport()?.textContent).toContain('ws69/fix')
  })
})
