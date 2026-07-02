// ---------------------------------------------------------------------------
// Extraction prompt builder (WS5-6 / AX1) — pure, electron-free.
// ---------------------------------------------------------------------------
// Frames the one-shot extraction call. The model receives the condensed
// transcript plus the titles of lessons that already exist (dedup context) and
// must reply with ONLY a JSON object matching the contract below. The parser
// (parse.ts) salvages/validates whatever comes back, so the prompt optimises
// for a capable-but-imperfect local model.
// ---------------------------------------------------------------------------

import { EXTRACTION_DEFAULTS, type ExtractionModelMessage } from './types'

/**
 * The JSON contract. Ollama's `format: 'json'` forces a JSON *object* (not a
 * bare array), so lessons are nested under a `lessons` key.
 */
export const EXTRACTION_SYSTEM_PROMPT = [
  'You are the Professor: a learning-reinforcement assistant for a developer who drives AI coding agents.',
  'You read a chat transcript between the developer and their agents and distil DURABLE, REUSABLE lessons worth remembering later.',
  '',
  'Record a lesson ONLY when the transcript shows something genuinely worth retaining:',
  '- concept: an idea, architecture, or mechanism the developer learned or should understand.',
  '- skill: a concrete technique, command, or workflow demonstrated.',
  '- correction: a rule the developer gave the agent ("always/never/prefer …") that should guide future runs.',
  '- goal: a stated intention or objective for the project or the developer.',
  '',
  'Rules:',
  '- Prefer FEW high-signal lessons over many trivial ones. Skip pleasantries, one-off debugging noise, and restating obvious code.',
  '- Do NOT duplicate or lightly reword a lesson whose title already exists (a list is provided).',
  '- title: a short, specific, self-contained summary (max ~90 chars).',
  '- content: 1-3 sentences of durable detail. No transcript quotes, no "the agent did X".',
  '- priority: "high" only for corrections/goals or load-bearing concepts; otherwise "medium" or "low".',
  '- tags: 0-5 lowercase keywords (languages, file extensions like "vue", tools, topics) that help resurface the lesson later.',
  '- scope: "global" for corrections and goals (they apply across projects); "project" for concept/skill tied to this codebase.',
  '',
  'Respond with ONLY valid JSON, no prose, no markdown fences, in exactly this shape:',
  '{"lessons":[{"type":"concept|skill|correction|goal","title":"…","content":"…","priority":"low|medium|high","tags":["…"],"scope":"project|global"}]}',
  'If nothing is worth recording, respond with {"lessons":[]}.'
].join('\n')

function renderExistingTitles(titles: string[]): string {
  const capped = titles
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, EXTRACTION_DEFAULTS.maxExistingTitles)
  if (capped.length === 0) return 'EXISTING LESSON TITLES (do not duplicate): (none yet)'
  return [
    'EXISTING LESSON TITLES (do not duplicate any of these):',
    ...capped.map((t) => `- ${t}`)
  ].join('\n')
}

/**
 * Build the `system` + `user` messages for the extraction call.
 * `transcript` is the condensed block from {@link condenseTranscript};
 * `existingTitles` are the developer's current lesson titles for dedup.
 */
export function buildExtractionMessages(
  transcript: string,
  existingTitles: string[]
): ExtractionModelMessage[] {
  const user = [
    renderExistingTitles(existingTitles),
    '',
    '--- SESSION TRANSCRIPT ---',
    transcript,
    '--- END TRANSCRIPT ---',
    '',
    'Extract the durable lessons now as JSON.'
  ].join('\n')

  return [
    { role: 'system', content: EXTRACTION_SYSTEM_PROMPT },
    { role: 'user', content: user }
  ]
}
