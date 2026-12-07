// familiar/squad/migrateBuiltIns.ts — idempotent startup migration for the
// built-in Familiar rename and Checks-first playbook cleanup (spec-squad-hardening
// SH1, SH2). Runs once before SquadRoster seeds/loads so existing installs
// rename their domain files, `.seeded.json` entries, and memory folders cleanly
// without losing user edits or creating duplicate built-ins.

import fs from 'fs/promises'
import path from 'path'

export interface BuiltInRename {
  oldId: string
  newId: string
  oldName: string
  newName: string
}

export const BUILT_IN_RENAMES: readonly BuiltInRename[] = [
  { oldId: 'vivi', newId: 'pip', oldName: 'Vivi', newName: 'Pip' },
  { oldId: 'cid', newId: 'orin', oldName: 'Cid', newName: 'Orin' },
  { oldId: 'eiko', newId: 'nora', oldName: 'Eiko', newName: 'Nora' },
  { oldId: 'cecil', newId: 'maren', oldName: 'Cecil', newName: 'Maren' },
  { oldId: 'rydia', newId: 'sage', oldName: 'Rydia', newName: 'Sage' }
]

const RENAME_BY_OLD_ID = new Map(BUILT_IN_RENAMES.map((r) => [r.oldId, r]))
const SEEDED_FILE = '.seeded.json'
const FRONTMATTER_RE = /^(---\r?\n)([\s\S]*?\r?\n)(---(?:\r?\n|$))([\s\S]*)$/

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException)?.code === 'ENOENT'

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target)
    return true
  } catch (err) {
    if (isMissing(err)) return false
    throw err
  }
}

/**
 * Rewrite an existing built-in domain file's frontmatter (`id` and untouched
 * `name`) and untouched built-in playbook cross-references / check lines.
 * Preserves custom user edits.
 */
export function migrateBuiltInFileContent(oldId: string, raw: string): string {
  const rename = RENAME_BY_OLD_ID.get(oldId)
  if (!rename) return raw

  const match = FRONTMATTER_RE.exec(raw)
  let frontmatter = ''
  let open = ''
  let close = ''
  let body = raw
  if (match) {
    ;[, open, frontmatter, close, body] = match
    // Update `id: <oldId>` (unquoted or quoted).
    frontmatter = frontmatter.replace(
      new RegExp(`^(id:[ \\t]*)(?:['"]?)${rename.oldId}(?:['"]?)([ \\t]*)$`, 'm'),
      `$1${rename.newId}$2`
    )
    // Update `name: <oldName>` only if it still matches the shipped built-in name.
    frontmatter = frontmatter.replace(
      new RegExp(`^(name:[ \\t]*)(?:['"]?)${rename.oldName}(?:['"]?)([ \\t]*)$`, 'm'),
      `$1${rename.newName}$2`
    )
  }

  // Update untouched built-in playbook cross-references and strip the old
  // manual check-running lines from Pip's playbook.
  if (oldId === 'vivi') {
    body = body
      .replace('Vivi looks after Development:', 'Pip looks after Development:')
      .replace(/, and run the[ \t]*\r?\n?[ \t]*project's checks before you finish/, '')
      .replace(/\r?\n- A check fails twice for the same reason\.(?=\r?\n|$)/, '')
  } else if (oldId === 'cid') {
    body = body
      .replace('Cid looks after Project management:', 'Orin looks after Project management:')
      .replace('Leave code to Vivi.', 'Leave code to Pip.')
  } else if (oldId === 'eiko') {
    body = body
      .replace('Eiko looks after App QA and design:', 'Nora looks after App QA and design:')
      .replace('data bugs to Vivi.', 'data bugs to Pip.')
  } else if (oldId === 'cecil') {
    body = body.replace(
      'Cecil looks after Docs and releases:',
      'Maren looks after Docs and releases:'
    )
  } else if (oldId === 'rydia') {
    body = body
      .replace('Rydia is the Professor.', 'Sage is the Professor.')
      .replace('agents, and Rydia makes sure', 'agents, and Sage makes sure')
      .replace('Everything Rydia writes is for', 'Everything Sage writes is for')
      .replace(/rydia-digest-/g, 'sage-digest-')
      .replace(/personal\/rydia-quiz-log/g, 'personal/sage-quiz-log')
  }

  return match ? `${open}${frontmatter}${close}${body}` : body
}

/** Update `scope: <oldId>` inside a moved memory note's frontmatter. */
export function migrateMemoryFileScope(oldId: string, newId: string, raw: string): string {
  const match = FRONTMATTER_RE.exec(raw)
  if (!match) return raw
  const [, open, frontmatter, close, body] = match
  const updated = frontmatter.replace(
    new RegExp(`^(scope:[ \\t]*)(?:['"]?)${oldId}(?:['"]?)([ \\t]*)$`, 'm'),
    `$1${newId}$2`
  )
  return updated === frontmatter ? raw : `${open}${updated}${close}${body}`
}

async function migrateMemoryFolder(memoryRoot: string, rename: BuiltInRename): Promise<void> {
  const oldDir = path.join(memoryRoot, rename.oldId)
  const newDir = path.join(memoryRoot, rename.newId)
  if (!(await exists(oldDir)) || (await exists(newDir))) return

  await fs.rename(oldDir, newDir)
  let entries: string[]
  try {
    entries = (await fs.readdir(newDir)).filter((n) => n.endsWith('.md'))
  } catch (err) {
    if (isMissing(err)) return
    throw err
  }
  for (const name of entries) {
    const file = path.join(newDir, name)
    try {
      const raw = await fs.readFile(file, 'utf8')
      const next = migrateMemoryFileScope(rename.oldId, rename.newId, raw)
      if (next !== raw) await fs.writeFile(file, next)
    } catch (err) {
      if (!isMissing(err)) {
        console.warn(`[squad] couldn't update scope in memory file ${name}:`, err)
      }
    }
  }
}

/**
 * Migrate `~/.kleron/familiars/` from the old built-in Familiar IDs to the new
 * ones. Safe to call on every startup: returns immediately once `.seeded.json`
 * carries `builtInsRenamed: true`, and every individual step is idempotent.
 */
export async function migrateBuiltInFamiliars(dir: string): Promise<void> {
  const seededPath = path.join(dir, SEEDED_FILE)
  let seededJson: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(await fs.readFile(seededPath, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      seededJson = parsed as Record<string, unknown>
    }
  } catch (err) {
    if (!isMissing(err)) {
      console.warn(`[squad] ${SEEDED_FILE} is unreadable during migration:`, err)
    }
  }

  if (seededJson?.builtInsRenamed === true) return

  // 1. Domain files (`<oldId>.md` -> `<newId>.md`).
  for (const rename of BUILT_IN_RENAMES) {
    const oldFile = path.join(dir, `${rename.oldId}.md`)
    const newFile = path.join(dir, `${rename.newId}.md`)
    if (!(await exists(oldFile)) || (await exists(newFile))) continue
    try {
      const raw = await fs.readFile(oldFile, 'utf8')
      const next = migrateBuiltInFileContent(rename.oldId, raw)
      await fs.writeFile(newFile, next, { flag: 'wx' })
      await fs.unlink(oldFile)
    } catch (err) {
      // EEXIST means another call raced and already created the destination.
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') {
        console.warn(`[squad] couldn't migrate ${rename.oldId}.md -> ${rename.newId}.md:`, err)
      }
    }
  }

  // 2. Memory folders (`memory/<oldId>/` -> `memory/<newId>/`).
  const memoryRoot = path.join(dir, 'memory')
  for (const rename of BUILT_IN_RENAMES) {
    try {
      await migrateMemoryFolder(memoryRoot, rename)
    } catch (err) {
      console.warn(
        `[squad] couldn't migrate memory/${rename.oldId} -> memory/${rename.newId}:`,
        err
      )
    }
  }

  // 3. `.seeded.json`: rewrite old IDs so removed built-ins stay clean and
  // migrated built-ins aren't re-seeded as duplicates.
  if (seededJson) {
    const rawIds = Array.isArray(seededJson.seeded) ? seededJson.seeded : []
    const mapped: string[] = []
    const seen = new Set<string>()
    for (const id of rawIds) {
      if (typeof id !== 'string') continue
      const nextId = RENAME_BY_OLD_ID.get(id)?.newId ?? id
      if (!seen.has(nextId)) {
        seen.add(nextId)
        mapped.push(nextId)
      }
    }
    const nextJson = { ...seededJson, seeded: mapped, builtInsRenamed: true }
    const tmp = `${seededPath}.tmp`
    await fs.writeFile(tmp, `${JSON.stringify(nextJson, null, 2)}\n`)
    await fs.rename(tmp, seededPath)
  }
}
