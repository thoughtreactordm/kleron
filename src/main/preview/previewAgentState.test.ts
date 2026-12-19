import { describe, it, expect } from 'vitest'
import { pickTargetSession, previewUnavailableError } from './previewAgentState'
import type { PreviewSession, PreviewStatus } from '../../shared/preview/preview'

function session(
  id: string,
  status: PreviewStatus,
  overrides: Partial<PreviewSession> = {}
): PreviewSession {
  return {
    id,
    kind: 'dev-server',
    worktreeId: id,
    projectRoot: '/site',
    projectSupport: {} as PreviewSession['projectSupport'],
    status,
    tabs: [],
    activeTabId: null,
    devServerPtyId: null,
    url: status === 'ready' ? 'http://localhost:3000' : null,
    staticUrl: null,
    debuggerAttached: status === 'ready',
    zoomFactor: 1,
    lastErrorLog: null,
    lastActiveAt: 0,
    createdAt: 0,
    ...overrides
  }
}

describe('pickTargetSession', () => {
  it('prefers ready over starting over sleeping', () => {
    const sessions = [session('a', 'sleeping'), session('b', 'starting'), session('c', 'ready')]
    expect(pickTargetSession(sessions, '/site')?.id).toBe('c')
    expect(pickTargetSession(sessions.slice(0, 2), '/site')?.id).toBe('b')
    expect(pickTargetSession(sessions.slice(0, 1), '/site')?.id).toBe('a')
  })

  it('only targets the root, and ignores static artifact sessions', () => {
    const sessions = [
      session('other', 'ready', { projectRoot: '/kleron' }),
      session('artifact', 'ready', { kind: 'static', projectRoot: null }),
      session('mine', 'crashed')
    ]
    expect(pickTargetSession(sessions, '/site')?.id).toBe('mine')
    expect(pickTargetSession(sessions, '/nowhere')).toBeNull()
  })

  it('breaks ties by the most recently active', () => {
    const sessions = [
      session('old', 'ready', { lastActiveAt: 1 }),
      session('new', 'ready', { lastActiveAt: 5 })
    ]
    expect(pickTargetSession(sessions, '/site')?.id).toBe('new')
  })

  it('considers every root when no folder is open', () => {
    expect(pickTargetSession([session('x', 'ready', { projectRoot: '/a' })], null)?.id).toBe('x')
  })
})

describe('previewUnavailableError', () => {
  it('is null for a ready session', () => {
    expect(previewUnavailableError(session('a', 'ready'))).toBeNull()
  })

  it('tells not started, starting, sleeping and crashed apart', () => {
    expect(previewUnavailableError(null)).toMatch(/No preview is running.*kleron_preview_start/)
    expect(previewUnavailableError(session('a', 'starting'))).toMatch(/still starting/)
    expect(previewUnavailableError(session('a', 'sleeping'))).toMatch(/asleep.*wake/)
    expect(previewUnavailableError(session('a', 'stopped'))).toMatch(/stopped/)
  })

  it('reports why a crash happened and the dev-server output tail', () => {
    const crashed = session('a', 'crashed', { lastErrorLog: 'Error: port 3000 in use' })
    const message = previewUnavailableError(crashed, 'Dev server exited (code 1).')
    expect(message).toContain('Dev server exited (code 1).')
    expect(message).toContain('port 3000 in use')
  })
})
