import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))
vi.mock('../typedIpc', () => ({ handleIpc: vi.fn() }))

const { collectSlashCommands } = await import('../slashCommandHandlers')

function writeMd(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content, 'utf-8')
}

describe('collectSlashCommands', () => {
  let tmpDir: string
  let homeDir: string
  let projectDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-slash-'))
    homeDir = path.join(tmpDir, 'home')
    projectDir = path.join(tmpDir, 'project')
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('scans Claude and Cursor directories, tags each brand, and lets project override global per brand', () => {
    writeMd(
      path.join(homeDir, '.claude/commands/deploy.md'),
      '---\ndescription: Global Claude deploy\n---\n'
    )
    writeMd(
      path.join(projectDir, '.claude/commands/deploy.md'),
      '---\ndescription: Project Claude deploy\nargument-hint: <env>\n---\n'
    )
    writeMd(
      path.join(projectDir, '.cursor/commands/deploy.md'),
      '---\ndescription: Project Cursor deploy\n---\n'
    )
    writeMd(
      path.join(projectDir, '.cursor/skills/refactor-ui/SKILL.md'),
      '---\ndescription: Refactor UI components\n---\n'
    )

    const entries = collectSlashCommands(homeDir, projectDir)
    const claudeDeploy = entries.find((e) => e.name === 'deploy' && e.brand === 'claude')
    const cursorDeploy = entries.find((e) => e.name === 'deploy' && e.brand === 'cursor')
    const cursorSkill = entries.find((e) => e.name === 'refactor-ui' && e.brand === 'cursor')

    expect(claudeDeploy).toMatchObject({
      description: 'Project Claude deploy',
      argumentHint: '<env>',
      source: 'project-command',
      brand: 'claude'
    })
    expect(cursorDeploy).toMatchObject({
      description: 'Project Cursor deploy',
      source: 'project-command',
      brand: 'cursor'
    })
    // Nested SKILL.md without frontmatter `name:` derives its folder name.
    expect(cursorSkill).toMatchObject({
      name: 'refactor-ui',
      description: 'Refactor UI components',
      source: 'project-skill',
      brand: 'cursor'
    })
  })

  it('lists a skill once, without the reference files in its folder', () => {
    writeMd(path.join(homeDir, '.claude/skills/pdf/SKILL.md'), '---\nname: pdf\n---\n')
    writeMd(path.join(homeDir, '.claude/skills/pdf/references/forms.md'), '# Forms\n')
    writeMd(path.join(homeDir, '.claude/commands/git/sync.md'), 'Sync\n')

    expect(collectSlashCommands(homeDir).map((e) => e.name)).toEqual(['git:sync', 'pdf'])
  })

  it('reads quoted and folded frontmatter, and hints that are not YAML strings', () => {
    writeMd(
      path.join(homeDir, '.claude/skills/deploy/SKILL.md'),
      '---\nname: "deploy"\ndescription: >-\n  Ship it\n  safely\nargument-hint: [env]\n---\n'
    )
    writeMd(
      path.join(homeDir, '.claude/commands/sync.md'),
      '---\ndescription: Sync\nargument-hint: [from] [to]\n---\n'
    )

    const [deploy, sync] = collectSlashCommands(homeDir)
    expect(deploy).toMatchObject({
      name: 'deploy',
      description: 'Ship it safely',
      argumentHint: '[env]'
    })
    expect(sync).toMatchObject({ description: 'Sync', argumentHint: '[from] [to]' })
  })
})
