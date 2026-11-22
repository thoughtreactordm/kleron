// familiar/squad/familiarFile.ts — read a domain file, `~/.kleron/familiars/<id>.md`
// (spec-familiar-squad §2). A bad file comes back as an error string for the
// squad list to show. It never throws.

import {
  FAMILIAR_EYE_COLORS,
  FAMILIAR_FUR_COLORS,
  FAMILIAR_SPECIES_IDS
} from '../../../shared/familiar/types'
import {
  FAMILIAR_ID_PATTERN,
  SQUAD_EVENT_TRIGGERS,
  parseSquadSchedule,
  type Familiar,
  type SquadAvatar,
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
 * `raw` with its frontmatter's `on:` set, leaving every other line (and its
 * comments) as you wrote it. Throws when the file has no frontmatter.
 */
export function withOn(raw: string, on: boolean): string {
  const open = raw.match(/^---\r?\n/)
  const close = open && /\r?\n---(\r?\n|$)/.exec(raw.slice(open[0].length - 1))
  if (!open || !close) throw new Error('the file has no frontmatter')
  const end = open[0].length - 1 + close.index
  const body = raw.slice(open[0].length, Math.max(open[0].length, end))
  const line = `on: ${on}`
  const head = /^on:.*$/m.test(body)
    ? open[0] + body.replace(/^on:.*$/m, line)
    : `${raw.slice(0, end)}\n${line}`
  return head + raw.slice(end)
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
        playbook: content.trim()
      }
    }
  } catch (err) {
    if (err instanceof FileError) return { ok: false, error: err.message }
    // Everything else is js-yaml rejecting the frontmatter.
    return { ok: false, error: `the frontmatter isn't valid YAML: ${(err as Error).message}` }
  }
}
