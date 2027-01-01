#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
// Lists every measured speed in an Ollama catalog file as fresh, expiring soon or expired.
// Usage: node scripts/check-catalog-expiry.mjs [--file <path>] [--now <iso>] [--engine <version>] [--strict]
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { daysUntilExpiry, expiryReason, releasesBehind } from '../src/shared/catalog/expiry.ts'

const SOON_DAYS = 60
const SEED = resolve(dirname(fileURLToPath(import.meta.url)), '../src/shared/catalog/seed.json')

function fail(message) {
  console.error(`[catalog-expiry] ${message}`)
  process.exit(2)
}

function readOptions() {
  try {
    const { values } = parseArgs({
      options: {
        file: { type: 'string', default: SEED },
        now: { type: 'string' },
        engine: { type: 'string' },
        strict: { type: 'boolean', default: false }
      }
    })
    return values
  } catch (err) {
    return fail(err.message)
  }
}

function readEntries(file) {
  try {
    const { entries } = JSON.parse(readFileSync(file, 'utf8'))
    if (Array.isArray(entries)) return entries
  } catch (err) {
    return fail(`could not read ${file}: ${err.message}`)
  }
  return fail(`${file} has no "entries" list`)
}

const { file, now: nowText, engine, strict } = readOptions()
const now = nowText === undefined ? Date.now() : Date.parse(nowText)
if (Number.isNaN(now)) fail(`--now "${nowText}" is not a date`)
if (engine !== undefined && releasesBehind(engine, engine) === undefined) {
  fail(`--engine "${engine}" is not a version such as 0.35.0`)
}

function statusOf(row) {
  const days = daysUntilExpiry(row.measuredAt, now)
  if (Number.isNaN(days)) return { status: 'expired', note: 'It has no readable date.' }
  const reason = expiryReason(row, { now, engineVersion: engine })
  if (reason) return { status: 'expired', note: reason }
  return days < SOON_DAYS
    ? { status: 'expiring soon', note: `${days} days left` }
    : { status: 'fresh', note: `${days} days left` }
}

const rows = readEntries(file).flatMap(({ id, measured }) =>
  (measured ?? []).map((row) => ({
    model: id,
    hardware: row.hwLabel,
    context: row.ctx,
    measured: String(row.measuredAt).slice(0, 10),
    engine: row.engineVersion ?? '(not recorded)',
    ...statusOf(row)
  }))
)
const count = (status) => rows.filter((r) => r.status === status).length
if (rows.length > 0) console.table(rows)
console.log(
  `${count('fresh')} fresh, ${count('expiring soon')} expiring soon, ${count('expired')} expired`
)
if (count('expired') > 0) {
  console.log('Kleron shows expired rows as estimates. Measure them again, or remove them.')
  if (strict) process.exit(1)
}
