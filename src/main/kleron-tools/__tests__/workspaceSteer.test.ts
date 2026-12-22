import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// modeSteer.ts reaches SettingsService, which imports electron's app.
vi.mock('electron', () => ({ app: { getPath: () => '' } }))

import { addFolder, setActiveRepo } from '../../services/projectState'
import { closeAllSpaces, showOnlyFolder } from '../../services/__tests__/spaceFixtures'
import { sessionSteer, workspaceBoundarySteer } from '../modeSteer'

const APP = path.resolve('/work/app')
const SITE = path.resolve('/work/site')

afterEach(closeAllSpaces)

describe('workspace steers', () => {
  it('lists every enforced folder as in bounds', () => {
    const steer = workspaceBoundarySteer([SITE, APP])
    expect(steer).toContain(`- ${SITE}\n- ${APP}`)
    expect(steer).toContain('all of them are in bounds')
  })

  it('keeps the single-folder wording for one root', () => {
    expect(workspaceBoundarySteer([SITE])).toContain('to the active workspace. If you need')
  })

  it('describes the workspace to a chat whose active repo is a secondary folder', () => {
    showOnlyFolder(APP)
    const added = addFolder(SITE)
    if (!added.ok) throw new Error('folder not added')
    setActiveRepo({ kind: 'folder', folderId: added.folder.id })
    const steer = sessionSteer(SITE, undefined, {
      workspaceRoots: [SITE, APP],
      workspaceBoundary: true
    })
    expect(steer).toContain('spans 2 folders')
    expect(steer).toContain(`- app (PM root): ${APP}`)
    expect(steer).toContain(`- site (active repo): ${SITE}`)
    expect(steer).toContain('Workspace boundary')
  })

  it('claims no confinement for a brand Kleron does not confine', () => {
    showOnlyFolder(APP)
    addFolder(SITE)
    const steer = sessionSteer(SITE, undefined, { workspaceRoots: [SITE, APP] })
    expect(steer).toContain('spans 2 folders')
    expect(steer).not.toContain('Workspace boundary')
  })

  it('says nothing of siblings to a session confined to one root', () => {
    showOnlyFolder(APP)
    addFolder(SITE)
    const steer = sessionSteer(SITE, undefined, {
      workspaceRoots: [SITE],
      workspaceBoundary: true
    })
    expect(steer).not.toContain('spans 2 folders')
    expect(steer).not.toContain(APP)
  })
})
