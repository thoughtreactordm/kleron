import { beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { setupHarness } from './_harness'
import { useAppStore } from '../app'
import { useWorkspaceStore } from '../workspace'
import type { Workspace } from '@shared/workspace'

// The open project is the PM root. When the PM root moves to another folder of
// the workspace, `currentProject` follows it, so the default chat/terminal cwd,
// slash commands, window title and git stop pointing at the old folder.

function workspace(id: string, pmRootId: string, name = 'Untitled Workspace'): Workspace {
  return {
    id,
    name,
    filePath: null,
    folders: [
      { id: 'f1', path: '/code/alpha', name: 'alpha', available: true },
      { id: 'f2', path: '/code/beta', name: 'beta', available: true }
    ],
    pmRootId,
    activeRepo: { kind: 'folder', folderId: pmRootId }
  } as Workspace
}

describe('app store — PM-root change', () => {
  let app: ReturnType<typeof useAppStore>
  let ws: ReturnType<typeof useWorkspaceStore>

  beforeEach(() => {
    setupHarness()
    app = useAppStore()
    ws = useWorkspaceStore()
  })

  it('follows the PM root and takes the new folder name when the name was the folder', async () => {
    ws.workspace = workspace('w1', 'f1')
    await nextTick()
    app.currentProject = { path: '/code/alpha', name: 'alpha' }
    ws.workspace = workspace('w1', 'f2')
    await nextTick()
    expect(app.currentProject).toEqual({ path: '/code/beta', name: 'beta' })
  })

  it('keeps a workspace name', async () => {
    ws.workspace = workspace('w1', 'f1', 'Mono')
    await nextTick()
    app.currentProject = { path: '/code/alpha', name: 'Mono' }
    ws.workspace = workspace('w1', 'f2', 'Mono')
    await nextTick()
    expect(app.currentProject).toEqual({ path: '/code/beta', name: 'Mono' })
  })

  it('leaves a project open (new workspace id) to openProject', async () => {
    ws.workspace = workspace('w1', 'f1')
    await nextTick()
    app.currentProject = { path: '/code/alpha', name: 'alpha' }
    ws.workspace = workspace('w2', 'f2')
    await nextTick()
    expect(app.currentProject).toEqual({ path: '/code/alpha', name: 'alpha' })
  })

  it('does nothing with no project open', async () => {
    ws.workspace = workspace('w1', 'f1')
    await nextTick()
    ws.workspace = workspace('w1', 'f2')
    await nextTick()
    expect(app.currentProject).toBeNull()
  })
})
