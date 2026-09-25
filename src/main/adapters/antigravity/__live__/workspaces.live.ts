// Live probe (WS21-14, K2): the language server's tracked-workspace cap.
// Lists what is tracked via GetWorkspaceInfos, then untracks ONLY leaked probe
// scratch workspaces (kleron-probe-*) via RemoveTrackedWorkspace, trying each
// candidate request shape until the entry actually disappears from the list.
// Real project and worktree paths are never touched.
import { describe, it, expect } from 'vitest'
import { AntigravityServerManager } from '../AntigravityServerManager'
import { writeResult } from './harness'

type Infos = { workspaceInfos?: Array<{ workspaceUri?: string }> }

function uriToPath(uri: string): string {
  return decodeURIComponent(uri.replace(/^file:\/\/\//, ''))
}

describe('K2: tracked workspaces', () => {
  it('lists tracked workspaces and untracks leaked probe scratch dirs', async () => {
    const server = AntigravityServerManager.shared()
    await server.ensureRunning()
    const list = async (): Promise<string[]> =>
      ((await server.callRpc<Infos>('GetWorkspaceInfos', {}, 15_000)).workspaceInfos ?? [])
        .map((w) => w.workspaceUri ?? '')
        .filter(Boolean)

    const before = await list()
    const probeUris = before.filter((u) => u.includes('kleron-probe-'))

    const shapes: Array<[string, (uri: string) => Record<string, string>]> = [
      ['workspace=path', (u) => ({ workspace: uriToPath(u) })],
      ['workspace=uri', (u) => ({ workspace: u })],
      ['workspaceUri=uri', (u) => ({ workspaceUri: u })],
      ['workspacePath=path', (u) => ({ workspacePath: uriToPath(u) })]
    ]

    const attempts: Array<{
      uri: string
      shape: string
      ok: boolean
      gone: boolean
      error?: string
    }> = []
    for (const uri of probeUris) {
      for (const [name, build] of shapes) {
        let ok = true
        let error: string | undefined
        try {
          await server.callRpc('RemoveTrackedWorkspace', build(uri), 15_000)
        } catch (err) {
          ok = false
          error = String(err).slice(0, 300)
        }
        const gone = !(await list()).includes(uri)
        attempts.push({ uri, shape: name, ok, gone, error })
        if (gone) break
      }
    }

    const after = await list()
    const file = await writeResult('orchestrator', 'K2', {
      countBefore: before.length,
      countAfter: after.length,
      before,
      attempts,
      after
    })
    expect(file).toBeTruthy()
  }, 180_000)
})
