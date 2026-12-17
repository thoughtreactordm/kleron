// familiar/squad/familiarFile.ts — read a domain file, `~/.kleron/familiars/<id>.md`
// (spec-familiar-squad §2). A bad file comes back as an error string for the
// squad list to show. It never throws.

import {
  FAMILIAR_EYE_COLORS,
  FAMILIAR_FUR_COLORS,
  FAMILIAR_SPECIES_IDS,
  FAMILIAR_TONES
} from '../../../shared/familiar/avatar'
import type { ReasoningEffort } from '../../../shared/modelCapabilities'
import {
  FAMILIAR_EFFORTS,
  FAMILIAR_ID_PATTERN,
  SQUAD_EVENT_TRIGGERS,
  parseSquadSchedule,
  type Familiar,
  type SquadAvatar,
  type SquadEventTrigger,
  type SquadTrigger
} from '../../../shared/familiar/squad'
import { parse as parseFrontmatter } from '../../util/frontmatter'

export type FamiliarFileResult = { ok: true; familiar: Familiar } | { ok: false; error: string }

class FileError extends Error {}

const fail = (message: string): never => {
  throw new FileError(message)
}

const oneOf = <T extends string>(values: readonly T[], v: unknown, field: string): T =>
  typeof v === 'string' && (values as readonly string[]).includes(v)
    ? (v as T)
    : fail(`${field} must be one of ${values.join(', ')}`)

const text = (v: unknown, field: string): string =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : fail(`${field} is required`)

function avatar(v: unknown): SquadAvatar {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return fail('avatar must be { species, color, accent }')
  }
  const a = v as Record<string, unknown>
  const look: SquadAvatar = {
    species: oneOf(FAMILIAR_SPECIES_IDS, a.species, 'avatar.species'),
    color: oneOf(FAMILIAR_FUR_COLORS, a.color, 'avatar.color')
  }
  if (a.accent !== undefined && a.accent !== null) {
    look.accent = oneOf(FAMILIAR_EYE_COLORS, a.accent, 'avatar.accent')
  }
  // Soft is the squad's tone (R29); a file names another only to need it (U20).
  if (a.tone !== undefined && a.tone !== null && a.tone !== 'soft') {
    look.tone = oneOf(FAMILIAR_TONES, a.tone, 'avatar.tone')
  }
  return look
}

function trigger(v: unknown): SquadTrigger {
  if (typeof v === 'string') return oneOf(SQUAD_EVENT_TRIGGERS, v, 'trigger')
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const { schedule, section, ...rest } = v as Record<string, unknown>
    if (Object.keys(rest).length === 0 && typeof schedule === 'string') {
      if (!parseSquadSchedule(schedule)) {
        fail(`schedule '${schedule}' must be '<days> <HH:MM>', e.g. 'mon 09:00' or 'mon-fri 08:00'`)
      }
      if (section !== undefined && section !== null && typeof section !== 'string') {
        fail(`schedule '${schedule}': section must be the name of a playbook section`)
      }
      const name = typeof section === 'string' ? section.trim().replace(/^#+\s*/, '') : ''
      return { schedule: schedule.trim(), ...(name ? { section: name } : {}) }
    }
  }
  return fail(`trigger ${JSON.stringify(v)} isn't one Kleron knows`)
}

function triggers(v: unknown): SquadTrigger[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) return fail('triggers must be a list')
  return v.map(trigger)
}

/**
 * `raw` with one top-level frontmatter key set to `value` (YAML, on one line),
 * leaving every other line (and its comments) as you wrote it. A block value
 * under the key (its indented lines) is replaced too. Throws when the file
 * has no frontmatter.
 */
function withKey(raw: string, key: string, value: string): string {
  const { start, end } = frontmatterSpan(raw)
  const body = raw.slice(start, Math.max(start, end))
  const line = `${key}: ${value}`
  const existing = new RegExp(`^${key}:.*(?:\\r?\\n[ \\t]+.*)*$`, 'm')
  const head = existing.test(body)
    ? raw.slice(0, start) + body.replace(existing, line)
    : `${raw.slice(0, end)}\n${line}`
  return head + raw.slice(end)
}

/** Where the frontmatter's lines start and end in `raw`. Throws when the file has none. */
function frontmatterSpan(raw: string): { start: number; end: number } {
  const open = raw.match(/^---\r?\n/)
  const close = open && /\r?\n---(\r?\n|$)/.exec(raw.slice(open[0].length - 1))
  if (!open || !close) throw new Error('the file has no frontmatter')
  return { start: open[0].length, end: open[0].length - 1 + close.index }
}

/**
 * Split a Familiar file into its verbatim YAML frontmatter header (including
 * `---` delimiters) and markdown playbook body. Throws when the file has no
 * frontmatter.
 */
export function splitFamiliarFile(raw: string): { head: string; body: string } {
  const open = raw.match(/^---\r?\n/)
  const close = open && /\r?\n---(?:\r?\n|$)/.exec(raw.slice(open[0].length - 1))
  if (!open || !close) throw new Error('the file has no frontmatter')
  const bodyStart = open[0].length - 1 + close.index + close[0].length
  return { head: raw.slice(0, bodyStart), body: raw.slice(bodyStart) }
}

/** Reassemble a split Familiar file, keeping frontmatter verbatim. */
export function joinFamiliarFile(head: string, body: string): string {
  const cleanHead = head.endsWith('\n') ? head : `${head}\n`
  const cleanBody = body.replace(/^\n+/, '')
  return cleanBody ? `${cleanHead}\n${cleanBody}` : cleanHead
}

/** `raw`'s frontmatter lines passed through `edit`, the rest as written. */
function editFrontmatter(raw: string, edit: (lines: string) => string): string {
  const { start, end } = frontmatterSpan(raw)
  return raw.slice(0, start) + edit(raw.slice(start, Math.max(start, end))) + raw.slice(end)
}

/**
 * `raw` holding event trigger `trigger` or not (the Squad tab's "Takes planning
 * cards"). A block list gains or loses one `- <trigger>` line, so the rest stays
 * as you wrote it; any other spelling of `triggers:` is written back as one flow
 * list. Unchanged when the file already says so. Throws when the file has no
 * frontmatter or its triggers don't parse.
 */
export function withEventTrigger(raw: string, trigger: SquadEventTrigger, held: boolean): string {
  const current = triggers(parseFrontmatter(raw).data.triggers)
  if (current.includes(trigger) === held) return raw
  const want = held ? [...current, trigger] : current.filter((t) => t !== trigger)
  const name = trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const edited = editFrontmatter(raw, (lines) =>
    held
      ? lines.replace(
          /^(triggers:[ \t]*(?:#.*)?\r?\n)([ \t]*)-(?=[ \t])/m,
          (_m, head: string, indent: string) => `${head}${indent}- ${trigger}\n${indent}-`
        )
      : lines.replace(
          new RegExp(`^[ \\t]*-[ \\t]*(['"]?)${name}\\1[ \\t]*(?:#.*)?(?:\\r?\\n|$)`, 'm'),
          ''
        )
  )
  if (sameTriggers(triggersOf(edited), want)) return edited
  return withKey(raw, 'triggers', `[${want.map((t) => JSON.stringify(t)).join(', ')}]`)
}

const triggersOf = (raw: string): SquadTrigger[] | null => {
  try {
    return triggers(parseFrontmatter(raw).data.triggers)
  } catch {
    // the surgical edit broke the list: the caller writes it back whole
    return null
  }
}

const sameTriggers = (a: SquadTrigger[] | null, b: SquadTrigger[]): boolean => {
  const key = (t: SquadTrigger): string => JSON.stringify(t)
  return !!a && a.length === b.length && b.every((t) => a.some((x) => key(x) === key(t)))
}

/** `raw` with its frontmatter's `on:` set. Throws when the file has no frontmatter. */
export function withOn(raw: string, on: boolean): string {
  return withKey(raw, 'on', String(on))
}

/** `raw` with its frontmatter's `avatar:` set (Change look). Throws when the file has no frontmatter. */
export function withAvatar(raw: string, look: SquadAvatar): string {
  const accent = look.accent ? `, accent: ${look.accent}` : ''
  const tone = look.tone && look.tone !== 'soft' ? `, tone: ${look.tone}` : ''
  return withKey(
    raw,
    'avatar',
    `{ species: ${look.species}, color: ${look.color}${accent}${tone} }`
  )
}

/** `raw` with its frontmatter's `agent:` set (`null` clears back to Squad default). Throws when the file has no frontmatter. */
export function withAgent(raw: string, agent: string | null): string {
  const trimmed = agent?.trim() || null
  const yaml =
    trimmed === null
      ? 'null'
      : /[:#\s'"[\]{},&*?|>!%@`]/.test(trimmed)
        ? JSON.stringify(trimmed)
        : trimmed
  return withKey(raw, 'agent', yaml)
}

/** `raw` with its frontmatter's `effort:` set (`null` clears back to Squad default). Throws when the file has no frontmatter. */
export function withEffort(raw: string, effort: ReasoningEffort | null): string {
  return withKey(raw, 'effort', effort ?? 'null')
}

/**
 * `raw` with the schedule of the trigger that works playbook `section` set, as
 * the shipped files write it (`- schedule: '…'` then `section: …`). Unchanged
 * when no trigger works that section, so an edited file is left as you wrote it.
 */
export function withSectionSchedule(raw: string, section: string, schedule: string): string {
  const name = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const trigger = new RegExp(
    `^([ \\t]*-[ \\t]*schedule:[ \\t]*).*?(\\r?\\n[ \\t]+section:[ \\t]*(['"]?)${name}\\3[ \\t]*)$`,
    'm'
  )
  return raw.replace(trigger, (_m, head: string, tail: string) => `${head}'${schedule}'${tail}`)
}

/** Parse the file whose stem is `id`. */
export function parseFamiliarFile(id: string, raw: string): FamiliarFileResult {
  try {
    if (!FAMILIAR_ID_PATTERN.test(id)) {
      fail('the file name must be lowercase letters, digits and dashes')
    }
    const { data, content } = parseFrontmatter(raw)
    if (Object.keys(data).length === 0) fail('the file has no frontmatter')
    if (data.id !== undefined && data.id !== id) {
      fail(`id '${String(data.id)}' doesn't match the file name '${id}'`)
    }
    if (data.on !== undefined && typeof data.on !== 'boolean') fail('on must be true or false')
    if (data.agent !== undefined && data.agent !== null && typeof data.agent !== 'string') {
      fail('agent must be a brand/model id or null')
    }
    const effort =
      data.effort !== undefined && data.effort !== null
        ? oneOf(FAMILIAR_EFFORTS, data.effort, 'effort')
        : null
    if (data.code !== undefined && typeof data.code !== 'boolean') {
      fail('code must be true or false')
    }
    const agent = typeof data.agent === 'string' && data.agent.trim() ? data.agent.trim() : null
    return {
      ok: true,
      familiar: {
        id,
        name: text(data.name, 'name'),
        avatar: avatar(data.avatar),
        outcome: text(data.outcome, 'outcome'),
        on: data.on === true,
        triggers: triggers(data.triggers),
        agent,
        ...(effort ? { effort } : {}),
        playbook: content.trim(),
        ...(data.code === false ? { code: false as const } : {})
      }
    }
  } catch (err) {
    // surfaced: returned as ok:false with the file's error
    if (err instanceof FileError) return { ok: false, error: err.message }
    // Everything else is js-yaml rejecting the frontmatter.
    return { ok: false, error: `the frontmatter isn't valid YAML: ${(err as Error).message}` }
  }
}
