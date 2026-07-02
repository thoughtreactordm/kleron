// ---------------------------------------------------------------------------
// Extraction response parser (WS5-6 / AX1) — pure, electron-free.
// ---------------------------------------------------------------------------
// Turns whatever the model returned into validated ExtractedLessonCandidate[].
// Mirrors the salvage → validate → drop → cap approach from docs/specs/
// professor.md §2: JSON.parse in try/catch, one brace-balanced salvage pass,
// per-candidate validation, dedup against existing + intra-batch titles, and a
// hard flood cap. Never throws on bad input — a garbled response yields [].
// ---------------------------------------------------------------------------

import {
  PROFESSOR_LESSON_TYPES,
  PROFESSOR_LESSON_PRIORITIES,
  type ProfessorLessonType,
  type ProfessorLessonPriority
} from '../../../../shared/professor'
import { EXTRACTION_DEFAULTS, type ExtractedLessonCandidate } from './types'

const TYPES = new Set<ProfessorLessonType>(PROFESSOR_LESSON_TYPES)
const PRIORITIES = new Set<ProfessorLessonPriority>(PROFESSOR_LESSON_PRIORITIES)
const MAX_TITLE_CHARS = 120
const MAX_TAGS = 5

interface ParseOptions {
  existingTitles?: string[]
  maxLessons?: number
}

/** Extract the first brace-balanced `{…}` block from noisy text (one salvage pass). */
function salvageJsonObject(raw: string): string | null {
  const start = raw.indexOf('{')
  if (start === -1) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return raw.slice(start, i + 1)
    }
  }
  return null
}

function parseLoose(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    const salvaged = salvageJsonObject(raw)
    if (!salvaged) return null
    try {
      return JSON.parse(salvaged)
    } catch {
      return null
    }
  }
}

function asLessonArray(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object') {
    const lessons = (parsed as { lessons?: unknown }).lessons
    if (Array.isArray(lessons)) return lessons
  }
  return []
}

function normalizeTag(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const tag = value.toLowerCase().trim().replace(/^#/, '')
  return tag || null
}

function normalizeTitleKey(title: string): string {
  return title.toLowerCase().replace(/\s+/g, ' ').trim()
}

function validateCandidate(raw: unknown): ExtractedLessonCandidate | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>

  const type = obj.type
  if (typeof type !== 'string' || !TYPES.has(type as ProfessorLessonType)) return null

  const title = typeof obj.title === 'string' ? obj.title.trim() : ''
  if (!title) return null

  const content = typeof obj.content === 'string' ? obj.content.trim() : ''

  const priority: ProfessorLessonPriority =
    typeof obj.priority === 'string' && PRIORITIES.has(obj.priority as ProfessorLessonPriority)
      ? (obj.priority as ProfessorLessonPriority)
      : 'medium'

  const tags = Array.isArray(obj.tags)
    ? [...new Set(obj.tags.map(normalizeTag).filter((t): t is string => !!t))].slice(0, MAX_TAGS)
    : []

  const scope: 'project' | 'global' = obj.scope === 'global' ? 'global' : 'project'

  return {
    type: type as ProfessorLessonType,
    title: title.slice(0, MAX_TITLE_CHARS),
    content,
    priority,
    tags,
    scope
  }
}

/**
 * Parse a raw model response into validated candidates. Drops malformed
 * entries, dedups (case-insensitively) against `existingTitles` and within the
 * batch, and caps the result at `maxLessons`.
 */
export function parseExtractionResponse(
  raw: string,
  options: ParseOptions = {}
): ExtractedLessonCandidate[] {
  const maxLessons = options.maxLessons ?? EXTRACTION_DEFAULTS.maxLessonsPerRun
  const seen = new Set(
    (options.existingTitles ?? []).map((t) => normalizeTitleKey(t)).filter(Boolean)
  )

  const parsed = parseLoose(raw)
  const candidates: ExtractedLessonCandidate[] = []

  for (const entry of asLessonArray(parsed)) {
    if (candidates.length >= maxLessons) break
    const candidate = validateCandidate(entry)
    if (!candidate) continue
    const key = normalizeTitleKey(candidate.title)
    if (seen.has(key)) continue
    seen.add(key)
    candidates.push(candidate)
  }

  return candidates
}
