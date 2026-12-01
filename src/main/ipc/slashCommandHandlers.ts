import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { handleIpc } from './typedIpc'

export interface SlashCommandEntry {
  name: string
  description: string
  argumentHint?: string
  /**
   * Optional display text rendered in the chat transcript in place of the raw
   * `/command [args]` the user typed. Set via `display-text:` frontmatter in
   * the command/skill markdown file. Falls back to the raw text when absent.
   */
  displayText?: string
  source: 'global-command' | 'global-skill' | 'project-command' | 'project-skill'
}

/**
 * Parse YAML frontmatter from a markdown file to extract name, description,
 * argument-hint, and display-text.
 */
function parseFrontmatter(content: string): {
  name?: string
  description?: string
  argumentHint?: string
  displayText?: string
} {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---/)
  if (!match) return {}

  const yaml = match[1]
  const name = yaml.match(/^name:\s*(.+)$/m)?.[1]?.trim()
  const description = yaml.match(/^description:\s*(.+)$/m)?.[1]?.trim()
  const argumentHint = yaml.match(/^argument-hint:\s*(.+)$/m)?.[1]?.trim()
  const displayText = yaml.match(/^display-text:\s*(.+)$/m)?.[1]?.trim()
  return { name, description, argumentHint, displayText }
}

/**
 * Recursively scan a directory for .md files and extract slash command metadata.
 */
function scanDirectory(
  dirPath: string,
  source: SlashCommandEntry['source'],
  prefix = ''
): SlashCommandEntry[] {
  const entries: SlashCommandEntry[] = []

  if (!fs.existsSync(dirPath)) return entries

  let items: fs.Dirent[]
  try {
    items = fs.readdirSync(dirPath, { withFileTypes: true })
  } catch {
    // unreadable commands directory (permissions or removed mid-scan): no commands from it
    return entries
  }

  for (const item of items) {
    const fullPath = path.join(dirPath, item.name)

    if (item.isDirectory()) {
      // Recurse into subdirectories with prefix (e.g., gsd/ -> gsd:)
      const subPrefix = prefix ? `${prefix}${item.name}:` : `${item.name}:`
      entries.push(...scanDirectory(fullPath, source, subPrefix))
    } else if (item.name.endsWith('.md')) {
      try {
        const content = fs.readFileSync(fullPath, 'utf-8')
        const fm = parseFrontmatter(content)

        // Derive name from frontmatter or filename
        const baseName = item.name.replace(/\.md$/, '')
        const name = fm.name || (prefix ? `${prefix}${baseName}` : baseName)
        const description = fm.description || ''

        entries.push({
          name,
          description,
          source,
          argumentHint: fm.argumentHint,
          displayText: fm.displayText
        })
      } catch {
        // Skip unreadable files
      }
    }
  }

  return entries
}

export function registerSlashCommandHandlers(): void {
  handleIpc('slashCommands:list', (_event, projectPath?: string): SlashCommandEntry[] => {
    const homedir = app.getPath('home')
    const claudeDir = path.join(homedir, '.claude')
    const entries: SlashCommandEntry[] = []

    // Global commands: ~/.claude/commands/
    entries.push(...scanDirectory(path.join(claudeDir, 'commands'), 'global-command'))

    // Global skills: ~/.claude/skills/
    entries.push(...scanDirectory(path.join(claudeDir, 'skills'), 'global-skill'))

    // Project-level commands and skills
    if (projectPath) {
      const projectClaude = path.join(projectPath, '.claude')
      entries.push(...scanDirectory(path.join(projectClaude, 'commands'), 'project-command'))
      entries.push(...scanDirectory(path.join(projectClaude, 'skills'), 'project-skill'))
    }

    // Deduplicate by name (project-level overrides global)
    const seen = new Map<string, SlashCommandEntry>()
    for (const entry of entries) {
      seen.set(entry.name, entry)
    }

    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  })
}
