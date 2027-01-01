import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, normalize } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyMuseMcpFirstTurnEnd,
  refreshMuseGuidanceCause,
  isMuseFolderTrusted,
  museMcpEligible,
  museMcpGuidanceCause,
  museMcpNoticeCause,
  museTrustFilePath,
  museVersionSupportsMcp,
  normalizeMuseTrustPath,
  parseGitWorktreeList,
  parseTrustDecisions,
  readTrustDecisions,
  museTrustTarget,
  resolveMuseTrust,
  type MuseGitRunner,
  type MuseTrustDecisions
} from '../museTrust'

const trustJson = (projects: Record<string, string>): string =>
  JSON.stringify({
    projects: Object.fromEntries(Object.entries(projects).map(([p, decision]) => [p, { decision }]))
  })

describe('normalizeMuseTrustPath', () => {
  it('strips the extended-length prefix and unifies separators, and case on Windows only', () => {
    expect(normalizeMuseTrustPath('\\\\?\\C:\\Work\\Proj', 'win32')).toBe('c:/work/proj')
    expect(normalizeMuseTrustPath('c:/work/proj/', 'win32')).toBe('c:/work/proj')
    expect(normalizeMuseTrustPath('/home/Me/Proj/', 'linux')).toBe('/home/Me/Proj')
    expect(normalizeMuseTrustPath('\\\\?\\UNC\\Server\\Share\\Proj')).toBe(
      normalizeMuseTrustPath('\\\\Server\\Share\\Proj')
    )
  })
})

describe('museTrustFilePath', () => {
  it('uses $XDG_CONFIG_HOME/muse/trust.json when set', () => {
    expect(museTrustFilePath({ XDG_CONFIG_HOME: 'C:\\cfg' }, 'C:\\home')).toBe(
      join('C:\\cfg', 'muse', 'trust.json')
    )
  })

  it('falls back to ~/.config/muse/trust.json', () => {
    expect(museTrustFilePath({}, 'C:\\home')).toBe(
      join('C:\\home', '.config', 'muse', 'trust.json')
    )
    expect(museTrustFilePath({ XDG_CONFIG_HOME: '  ' }, 'C:\\home')).toBe(
      join('C:\\home', '.config', 'muse', 'trust.json')
    )
  })
})

describe('parseTrustDecisions', () => {
  it('keeps only trusted decisions, keyed by normalized path', () => {
    const trusted = parseTrustDecisions(
      trustJson({ '\\\\?\\C:\\Trusted': 'trusted', 'C:\\Other': 'denied' })
    )
    expect(isMuseFolderTrusted('C:/Trusted', trusted)).toBe(true)
    expect(isMuseFolderTrusted('C:\\Other', trusted)).toBe(false)
  })

  it('fails closed on damaged or unexpected shapes', () => {
    expect(parseTrustDecisions('not json')).toEqual(new Map())
    expect(parseTrustDecisions('{}')).toEqual(new Map())
    expect(parseTrustDecisions('{"projects":[]}')).toEqual(new Map())
    expect(parseTrustDecisions('{"projects":{"C:\\\\X":"trusted"}}')).toEqual(new Map())
    expect(parseTrustDecisions('[]')).toEqual(new Map())
  })
})

describe('readTrustDecisions', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'muse-trust-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('reads a real trust file', () => {
    const file = join(dir, 'trust.json')
    writeFileSync(file, trustJson({ [dir]: 'trusted' }))
    expect(isMuseFolderTrusted(dir, readTrustDecisions(file))).toBe(true)
  })

  it('is empty when the file is missing or damaged', () => {
    expect(readTrustDecisions(join(dir, 'missing.json'))).toEqual(new Map())
    const file = join(dir, 'trust.json')
    writeFileSync(file, '{oops')
    expect(readTrustDecisions(file)).toEqual(new Map())
  })
})

describe('parseGitWorktreeList', () => {
  it('collects porcelain worktree paths', () => {
    const out = 'worktree C:/repo\nHEAD abc\nbranch refs/heads/main\n\nworktree C:/wt-1\nHEAD def\n'
    expect(parseGitWorktreeList(out)).toEqual(['C:/repo', 'C:/wt-1'])
  })
})

const gitReturning =
  (answers: { commonDir?: string; worktrees?: string }): MuseGitRunner =>
  async (args) => {
    if (args.includes('--git-common-dir')) return answers.commonDir ?? null
    if (args.includes('worktree')) return answers.worktrees ?? null
    return null
  }

describe('resolveMuseTrust', () => {
  const MAIN = 'C:\\repo'
  const WT = 'C:\\wt-feature'
  const trustedMain = parseTrustDecisions(trustJson({ [MAIN]: 'trusted' }))

  it('a trusted folder needs no flag and runs no git', async () => {
    let calls = 0
    const runGit: MuseGitRunner = async () => {
      calls++
      return null
    }
    const res = await resolveMuseTrust({ cwd: MAIN, decisions: trustedMain, runGit })
    expect(res).toEqual({
      trustedDirectly: true,
      worktreeOfTrusted: false,
      trustWorkspaceFlag: false
    })
    expect(calls).toBe(0)
  })

  it('a worktree of a trusted checkout gets the flag', async () => {
    const runGit = gitReturning({
      commonDir: 'C:/repo/.git',
      worktrees: `worktree ${MAIN}\n\nworktree ${WT}\n`
    })
    const res = await resolveMuseTrust({ cwd: WT, decisions: trustedMain, runGit })
    expect(res.trustWorkspaceFlag).toBe(true)
    expect(res.worktreeOfTrusted).toBe(true)
    expect(res.trustedDirectly).toBe(false)
  })

  it('an untrusted folder never gets the flag', async () => {
    const runGit = gitReturning({
      commonDir: 'C:/elsewhere/.git',
      worktrees: 'worktree C:\\elsewhere\n\nworktree C:\\random\n'
    })
    const res = await resolveMuseTrust({ cwd: 'C:\\random', decisions: trustedMain, runGit })
    expect(res.trustWorkspaceFlag).toBe(false)
  })

  it('a worktree of an untrusted checkout never gets the flag', async () => {
    const runGit = gitReturning({
      commonDir: 'C:/repo2/.git',
      worktrees: `worktree C:\\repo2\n\nworktree ${WT}\n`
    })
    const res = await resolveMuseTrust({ cwd: WT, decisions: trustedMain, runGit })
    expect(res.trustWorkspaceFlag).toBe(false)
    expect(res.worktreeOfTrusted).toBe(false)
  })

  it('a forged .git file is not proof: the folder must be in the main checkout worktree list', async () => {
    const runGit = gitReturning({
      commonDir: 'C:/repo/.git',
      worktrees: `worktree ${MAIN}\n`
    })
    const res = await resolveMuseTrust({
      cwd: 'C:\\downloaded-copy',
      decisions: trustedMain,
      runGit
    })
    expect(res.trustWorkspaceFlag).toBe(false)
  })

  it('a worktree the user refused in Muse never gets the flag, though its checkout is trusted', async () => {
    const runGit = gitReturning({
      commonDir: 'C:/repo/.git',
      worktrees: `worktree ${MAIN}\n\nworktree ${WT}\n`
    })
    const decisions = parseTrustDecisions(trustJson({ [MAIN]: 'trusted', [WT]: 'untrusted' }))
    const res = await resolveMuseTrust({ cwd: WT, decisions, runGit })
    expect(res.trustWorkspaceFlag).toBe(false)
    expect(res.worktreeOfTrusted).toBe(false)
  })

  describe('with folders trusted in Kleron', () => {
    const none = new Map<string, 'trusted' | 'refused'>()
    const worktree = gitReturning({
      commonDir: '/repo/.git',
      worktrees: 'worktree /repo\n\nworktree /wt\n'
    })
    const noGit: MuseGitRunner = async () => null

    it('passes the flag for the folder itself, git repository or not', async () => {
      const opts = { decisions: none, trustedFolders: ['/plain'], runGit: noGit }
      expect(await resolveMuseTrust({ cwd: '/plain/', ...opts })).toEqual({
        trustedDirectly: false,
        worktreeOfTrusted: false,
        trustWorkspaceFlag: true,
        trustedInKleron: true
      })
      const other = await resolveMuseTrust({ cwd: '/plain/inner', ...opts })
      expect(other.trustWorkspaceFlag).toBe(false)
    })

    it('covers a worktree of a trusted checkout', async () => {
      const res = await resolveMuseTrust({
        cwd: '/wt',
        decisions: none,
        trustedFolders: ['/repo'],
        runGit: worktree
      })
      expect(res).toMatchObject({ worktreeOfTrusted: true, trustWorkspaceFlag: true })
    })

    it('never overrides a refusal in Muse, for the folder or its checkout', async () => {
      const refused = (path: string): MuseTrustDecisions =>
        parseTrustDecisions(trustJson({ [path]: 'untrusted' }))
      const folder = await resolveMuseTrust({
        cwd: '/repo',
        decisions: refused('/repo'),
        trustedFolders: ['/repo'],
        runGit: noGit
      })
      expect(folder).toMatchObject({ trustWorkspaceFlag: false, refused: true })
      const viaCheckout = await resolveMuseTrust({
        cwd: '/wt',
        decisions: refused('/repo'),
        trustedFolders: ['/repo'],
        runGit: worktree
      })
      expect(viaCheckout).toMatchObject({ trustWorkspaceFlag: false, refused: true })
    })

    it('names the project of a worktree nobody decided on, but not of a forged one', async () => {
      const at = (cwd: string): Promise<unknown> =>
        resolveMuseTrust({ cwd, decisions: none, trustedFolders: [], runGit: worktree })
      expect(await at('/wt')).toMatchObject({
        trustWorkspaceFlag: false,
        projectFolder: normalize('/repo')
      })
      expect(await at('/forged')).not.toHaveProperty('projectFolder')
      expect(await museTrustTarget('/wt', worktree)).toBe(normalize('/repo'))
      expect(await museTrustTarget('/forged/', worktree)).toBe('/forged')
    })

    it('matches however the path is written', async () => {
      const res = await resolveMuseTrust({
        cwd: '\\\\?\\C:\\Work\\Proj\\',
        decisions: none,
        trustedFolders: ['C:/Work/Proj'],
        runGit: noGit
      })
      expect(res.trustWorkspaceFlag).toBe(true)
    })

    it('leaves Muse to its own trust when it has it', async () => {
      const res = await resolveMuseTrust({
        cwd: '/repo',
        decisions: parseTrustDecisions(trustJson({ '/repo': 'trusted' })),
        trustedFolders: ['/repo'],
        runGit: noGit
      })
      expect(res).toEqual({
        trustedDirectly: true,
        worktreeOfTrusted: false,
        trustWorkspaceFlag: false
      })
    })
  })

  it('git failing means no flag', async () => {
    const res = await resolveMuseTrust({
      cwd: WT,
      decisions: trustedMain,
      runGit: async () => null
    })
    expect(res).toEqual({
      trustedDirectly: false,
      worktreeOfTrusted: false,
      trustWorkspaceFlag: false
    })
  })

  it('a missing or damaged trust.json means no flag', async () => {
    const runGit = gitReturning({
      commonDir: 'C:/repo/.git',
      worktrees: `worktree ${MAIN}\n\nworktree ${WT}\n`
    })
    const res = await resolveMuseTrust({
      cwd: WT,
      decisions: new Map(),
      runGit
    })
    expect(res.trustWorkspaceFlag).toBe(false)
  })
})

describe('museVersionSupportsMcp', () => {
  it('1.5.4 or newer only; unknown counts as old', () => {
    expect(museVersionSupportsMcp('1.5.4')).toBe(true)
    expect(museVersionSupportsMcp('1.6.0')).toBe(true)
    expect(museVersionSupportsMcp('2.0.0')).toBe(true)
    expect(museVersionSupportsMcp('1.5.3')).toBe(false)
    expect(museVersionSupportsMcp('1.5.0')).toBe(false)
    expect(museVersionSupportsMcp(undefined)).toBe(false)
    expect(museVersionSupportsMcp(null)).toBe(false)
    expect(museVersionSupportsMcp('')).toBe(false)
  })
})

describe('museMcpGuidanceCause', () => {
  it('eligible only with a new enough version and trust by either route', () => {
    expect(
      museMcpGuidanceCause({ version: '1.5.4', trustedDirectly: true, worktreeOfTrusted: false })
    ).toBeNull()
    expect(
      museMcpGuidanceCause({ version: '1.5.4', trustedDirectly: false, worktreeOfTrusted: true })
    ).toBeNull()
    expect(
      museMcpGuidanceCause({ version: '1.5.3', trustedDirectly: true, worktreeOfTrusted: false })
    ).toBe('update-muse')
    expect(
      museMcpGuidanceCause({ version: undefined, trustedDirectly: true, worktreeOfTrusted: false })
    ).toBe('update-muse')
    expect(
      museMcpGuidanceCause({ version: '1.5.4', trustedDirectly: false, worktreeOfTrusted: false })
    ).toBe('trust-folder')
  })
})

describe('museMcpGuidanceCause for trust given or refused', () => {
  const facts = { version: '1.5.4', trustedDirectly: false, worktreeOfTrusted: false }

  it('has nothing to say once the folder is trusted in Kleron', () => {
    expect(museMcpGuidanceCause({ ...facts, trustedInKleron: true })).toBeNull()
  })

  it('tells a refusal apart from a folder nobody decided on, and an old Muse from both', () => {
    expect(museMcpGuidanceCause(facts)).toBe('trust-folder')
    expect(museMcpGuidanceCause({ ...facts, refused: true })).toBe('folder-refused')
    expect(museMcpGuidanceCause({ ...facts, refused: true, version: '1.5.0' })).toBe('update-muse')
  })
})

describe('museMcpEligible', () => {
  const base = { trustedDirectly: true, worktreeOfTrusted: false, versionUnknown: false }

  it('follows the prediction until Muse connects, then the connection', () => {
    expect(museMcpEligible({ cause: null, corrected: false, ...base }, false)).toBe(true)
    expect(museMcpEligible({ cause: 'trust-folder', corrected: false, ...base }, false)).toBe(false)
    expect(museMcpEligible(undefined, false)).toBe(false)
    // Connected after all: too late for the first turn, or somewhere we predicted it couldn't.
    expect(museMcpEligible({ cause: null, corrected: true, ...base }, true)).toBe(true)
    expect(museMcpEligible({ cause: 'trust-folder', corrected: false, ...base }, true)).toBe(true)
  })
})

describe('guidance state after a first turn that never connected', () => {
  const base = { trustedDirectly: true, worktreeOfTrusted: false, versionUnknown: false }

  it('an eligible chat flips to corrected and reports the start-new-chat cause', () => {
    const before = { cause: null, corrected: false, ...base }
    const after = applyMuseMcpFirstTurnEnd(before)
    expect(after.corrected).toBe(true)
    expect(museMcpNoticeCause(after)).toBe('start-new-chat')
    expect(before.corrected).toBe(false)
  })

  it('an ineligible chat keeps its cause', () => {
    const after = applyMuseMcpFirstTurnEnd({ cause: 'trust-folder', corrected: false, ...base })
    expect(after).toEqual({ cause: 'trust-folder', corrected: false, ...base })
    expect(museMcpNoticeCause(after)).toBe('trust-folder')
  })

  it('a cause computed with an unknown version refreshes once the version is known', () => {
    const pending = {
      cause: 'update-muse' as const,
      corrected: false,
      trustedDirectly: true,
      worktreeOfTrusted: false,
      versionUnknown: true
    }
    expect(refreshMuseGuidanceCause(pending, undefined)).toBe(pending)
    const refreshed = refreshMuseGuidanceCause(pending, '1.5.4')
    expect(refreshed.cause).toBeNull()
    expect(refreshed.versionUnknown).toBe(false)
    expect(refreshMuseGuidanceCause(refreshed, '0.1.0')).toBe(refreshed)
  })
})
