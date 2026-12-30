import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { pickInstallers } from '../release-artifacts.mjs'

const root = resolve(__dirname, '../..')
const script = join(root, 'scripts/release-artifacts.mjs')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const linux = (v: string): string[] => [`Kleron-${v}.AppImage`, `Kleron_${v}_amd64.deb`]

describe('pickInstallers', () => {
  it("finds a platform's own installers, whatever else is there", () => {
    const names = ['builder-debug.yml', 'Kleron-0.30.0-setup.exe', ...linux('0.30.0')]
    expect(pickInstallers('win', names, '0.30.0')).toEqual(['Kleron-0.30.0-setup.exe'])
    expect(pickInstallers('linux', names, '0.30.0')).toEqual(linux('0.30.0'))
  })

  it.each(linux('0.30.0'))('fails when only %s is there', (only) => {
    expect(() => pickInstallers('linux', [only], '0.30.0')).toThrow(
      /^Missing from the linux build: [^,]+\. Found/
    )
  })

  it('does not take the installers of another version', () => {
    expect(() => pickInstallers('linux', linux('0.30.0-rc.1'), '0.30.0')).toThrow('Missing')
    expect(pickInstallers('linux', linux('0.30.0-rc.1'), '0.30.0-rc.1')).toHaveLength(2)
  })
})

describe('as a workflow runs it', () => {
  let dir: string
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'kleron-release-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const run = (platform: string): ReturnType<typeof spawnSync> =>
    spawnSync(process.execPath, [script, platform, dir], { encoding: 'utf8' })

  it('lists the files to attach, and fails on an empty one', () => {
    for (const name of linux(version)) writeFileSync(join(dir, name), 'x')
    expect(String(run('linux').stdout).trim().split('\n')).toEqual(
      linux(version).map((name) => join(dir, name))
    )
    writeFileSync(join(dir, linux(version)[1]!), '')
    expect(run('linux')).toMatchObject({
      status: 1,
      stderr: expect.stringContaining('::error::Empty')
    })
  })

  it('fails for a platform it does not know', () => {
    expect(run('mac')).toMatchObject({ status: 1, stderr: expect.stringContaining('"mac"') })
  })
})
