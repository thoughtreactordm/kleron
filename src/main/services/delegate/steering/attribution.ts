// Traces new check failures back to the delegate job that introduced the failing line, edited
// the file, or edited an imported file. Unattributable failures report as unclear, never as a
// pass or another job's fault.

import { readFileSync, statSync } from 'fs'
import { readFile } from 'fs/promises'
import { dirname, extname, relative, resolve, sep } from 'path'
import type { CheckFailure, CheckResult } from '../../../../shared/checks'
import type { SteeringGate } from '../../../../shared/delegate/steering'

/** One file as a job left it. `null` text: absent, unreadable or over the size cap. */
export interface TaggedWrite {
  path: string
  before: string | null
  after: string | null
  /** When the file last changed before the job first wrote it. */
  changedAt?: number
}

export interface GateJob {
  jobId: string
  startedAt: number
  writes: TaggedWrite[]
}

/** Past this a file is traced by name only, so tags stay small in memory and on disk. */
const MAX_TAGGED_BYTES = 256 * 1024
/** Import hops followed from a failing file, and files read per trace. */
const MAX_IMPORT_DEPTH = 3
const MAX_IMPORT_FILES = 150
/** Failures quoted in one gate's summary. */
const QUOTED = 3
const QUOTE_MAX_CHARS = 220

export function readTag(path: string): string | null {
  try {
    return statSync(path).size > MAX_TAGGED_BYTES ? null : readFileSync(path, 'utf8')
  } catch {
    // absent (a new file's `before`, a deleted file's `after`): that is the answer
    return null
  }
}

export function fileChangedAt(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs
  } catch {
    // absent or unreadable: there is no earlier change to know of
    return undefined
  }
}

interface Trace {
  jobIds: string[]
  /** One job, and nothing else can have caused it as far as the tags show. */
  certain: boolean
  /** The failing line is one the job wrote: its fault even with no earlier run to compare. */
  byLine?: true
}

const UNTRACED: Trace = { jobIds: [], certain: false }

export const samePath = (a: string, b: string): boolean =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

const linesOf = (text: string): string[] => text.split(/\r?\n/).map((l) => l.trim())

/** True when the job's own edit put `line` in the file. */
function introduced(write: TaggedWrite, line: string): boolean {
  if (write.after === null) return false
  const count = (text: string | null): number =>
    text === null ? 0 : linesOf(text).filter((l) => l === line).length
  return count(write.after) > count(write.before)
}

interface Writer {
  jobId: string
  write: TaggedWrite
}

const idsOf = (writers: readonly Writer[]): string[] => [...new Set(writers.map((w) => w.jobId))]

/**
 * Someone else changed the file between the last check run and the job, so an error in it may be
 * theirs. Not known when the job's edit was only seen once it was done: the two texts are alike.
 */
function editedBefore({ before, after, changedAt }: TaggedWrite, lastRunAt?: number): boolean {
  if (changedAt === undefined || lastRunAt === undefined) return false
  return changedAt > lastRunAt && before !== after
}

const IMPORT = /(?:\bfrom|\bimport|\brequire|\bmock)\s*\(?\s*['"]([^'"\n]+)['"]/g
const EXTENSIONS = ['', '.ts', '.tsx', '.vue', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']
const withoutExt = (p: string): string => p.slice(0, p.length - extname(p).length)

/** Traces failures in one checkout, caching the files it reads. */
export class FailureTracer {
  private texts = new Map<string, Promise<string | null>>()

  constructor(
    private readonly dir: string,
    /** Every job that may have written here, oldest first. */
    private readonly jobs: readonly GateJob[]
  ) {}

  /** `lastRunAt`: when the run that these failures are new against began. */
  async trace(failure: CheckFailure, lastRunAt?: number): Promise<Trace> {
    const path = failure.file ? resolve(this.dir, failure.file) : null
    if (path) {
      const own = await this.traceWriters(path, failure.line, lastRunAt)
      if (own) return own
    }
    const message = failure.message.split('\\').join('/')
    const named = this.writersWhere((w) =>
      namesFile(message, relative(this.dir, w.path).split(sep).join('/'), this.dir)
    )
    const linked = named.length || !path ? named : await this.traceImports(path)
    if (linked.length === 0) return UNTRACED
    const jobIds = idsOf(linked)
    // No job wrote the failing file itself, so a change to it since the last run is someone else's.
    const edited =
      path !== null && lastRunAt !== undefined && (fileChangedAt(path) ?? 0) > lastRunAt
    const certain =
      jobIds.length === 1 && !edited && !linked.some((w) => editedBefore(w.write, lastRunAt))
    return { jobIds, certain }
  }

  private writersWhere(match: (write: TaggedWrite) => boolean): Writer[] {
    return this.jobs.flatMap(({ jobId, writes }) =>
      writes.filter(match).map((write) => ({ jobId, write }))
    )
  }

  private read(path: string): Promise<string | null> {
    let text = this.texts.get(path)
    if (!text) {
      // absent or unreadable: nothing to trace through
      text = readFile(path, 'utf8').catch(() => null)
      this.texts.set(path, text)
    }
    return text
  }

  private async traceWriters(
    path: string,
    line: number | undefined,
    lastRunAt: number | undefined
  ): Promise<Trace | null> {
    const writers = this.writersWhere((w) => samePath(w.path, path))
    if (writers.length === 0) return null
    const now = await this.read(path)
    const failing = line && now !== null ? linesOf(now)[line - 1] : undefined
    // A lone bracket or blank line is in every version of a file: it traces nothing.
    if (failing && failing.length > 3) {
      const authors = writers.filter((w) => introduced(w.write, failing)).map((w) => w.jobId)
      if (authors.length === 1) return { jobIds: authors, certain: true, byLine: true }
      if (authors.length > 1) return { jobIds: authors, certain: false }
    }
    // Someone else (the user, the agent itself) may have edited it before the job, or since.
    const [{ write }] = writers
    const untouched = write.after === now && !editedBefore(write, lastRunAt)
    return { jobIds: idsOf(writers), certain: writers.length === 1 && untouched }
  }

  /** Jobs whose files the failing one imports; the nearest hop wins. */
  private async traceImports(start: string): Promise<Writer[]> {
    const seen = new Set([start])
    let frontier = [start]
    for (let depth = 0; depth < MAX_IMPORT_DEPTH && frontier.length > 0; depth++) {
      const linked: Writer[] = []
      const next: string[] = []
      for (const file of frontier) {
        const text = await this.read(file)
        if (text === null) continue
        for (const [, spec] of text.matchAll(IMPORT)) {
          linked.push(...this.writersWhere((w) => importsPath(file, spec, w.path)))
          if (!spec.startsWith('.') || seen.size >= MAX_IMPORT_FILES) continue
          const target = await this.resolveImport(resolve(dirname(file), spec))
          if (target && !seen.has(target)) {
            seen.add(target)
            next.push(target)
          }
        }
      }
      if (linked.length > 0) return linked
      frontier = next
    }
    return []
  }

  private async resolveImport(base: string): Promise<string | null> {
    for (const candidate of [...EXTENSIONS.map((e) => base + e), resolve(base, 'index.ts')]) {
      if ((await this.read(candidate)) !== null) return candidate
    }
    return null
  }
}

/** Whether `message` names the file at `rel`, and not one whose longer path only ends the same way. */
function namesFile(message: string, rel: string, dir: string): boolean {
  const root = `${dir.split(sep).join('/')}/`
  for (let at = message.indexOf(rel); at >= 0; at = message.indexOf(rel, at + 1)) {
    const before = message.slice(0, at)
    const starts = !/[\w@./~-]$/.test(before) || /(?:^|[^\w@./~-])\.\/$/.test(before)
    if ((starts || before.endsWith(root)) && !/^\w/.test(message.slice(at + rel.length)))
      return true
  }
  return false
}

/** Whether `spec`, imported from `file`, is `written`. An alias matches by its path after the alias. */
function importsPath(file: string, spec: string, written: string): boolean {
  const targets = [written, withoutExt(written), withoutExt(written).replace(/[\\/]index$/, '')]
  if (spec.startsWith('.')) {
    const base = resolve(dirname(file), spec)
    return targets.some((t) => samePath(t, base) || samePath(t, withoutExt(base)))
  }
  const tail = spec.split('/').slice(1).join('/')
  return tail.includes('/') && targets.some((t) => t.split(sep).join('/').endsWith(`/${tail}`))
}

function quote(failures: readonly CheckFailure[]): string {
  const shown = failures.slice(0, QUOTED).map((f) => {
    const at = f.file ? `${f.file}${f.line ? `:${f.line}` : ''} ` : ''
    const text = `${at}${f.test ? `${f.test}: ` : ''}${f.message}`.replace(/\s+/g, ' ').trim()
    return text.length > QUOTE_MAX_CHARS ? `${text.slice(0, QUOTE_MAX_CHARS)}…` : text
  })
  const more = failures.length - shown.length
  return shown.join(' | ') + (more > 0 ? ` | and ${more} more` : '')
}

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`

/** One check, judged for each job in turn. */
async function judge(
  result: CheckResult,
  jobs: readonly GateJob[],
  tracer: FailureTracer
): Promise<Map<string, SteeringGate>> {
  const name = result.name
  const all = (gate: Omit<SteeringGate, 'name'>): Map<string, SteeringGate> =>
    new Map(jobs.map((j) => [j.jobId, { name, ...gate }]))
  const unclear = (summary: string): Omit<SteeringGate, 'name'> => ({
    passed: false,
    unclear: true,
    summary
  })

  if (result.status === 'passed') return all({ passed: true, summary: 'passed' })
  if (result.status !== 'failed' || result.failures.length === 0) {
    const why = result.note ?? result.summary?.[0]
    return all(unclear(`${result.status}, no failures to trace${why ? `: ${why}` : ''}`))
  }

  const compared = result.fresh !== undefined
  const failures = result.fresh ?? result.failures
  const older = result.failureCount - (result.freshCount ?? 0)
  if (compared && failures.length === 0) {
    return all({ passed: true, summary: `no new failures (${older} from before)` })
  }

  const traced = await Promise.all(
    failures.map(async (f) => ({ f, to: await tracer.trace(f, result.comparedAt) }))
  )
  const untraced = traced.filter((t) => t.to.jobIds.length === 0).map((t) => t.f)
  // Past the cap a failure was counted but not kept, so it can't be traced.
  const unseen = (compared ? (result.freshCount ?? 0) : result.failureCount) - failures.length

  return new Map(
    jobs.map(({ jobId }): [string, SteeringGate] => {
      const linked = traced.filter((t) => t.to.jobIds.includes(jobId))
      const own = linked.filter((t) => (compared ? t.to.certain : t.to.byLine)).map((t) => t.f)
      const shared = linked.filter((t) => !t.to.certain)
      if (!compared && own.length === 0) {
        const what = linked.length
          ? `${count(linked.length, 'failure')} in or near this job's files`
          : `${count(result.failureCount, 'failure')}, none traced to this job`
        const detail = linked.length ? `: ${quote(linked.map((t) => t.f))}` : ''
        return [jobId, { name, ...unclear(`${what}; no earlier run to compare with${detail}`) }]
      }
      if (own.length > 0) {
        return [
          jobId,
          {
            name,
            passed: false,
            summary: `${count(own.length, 'new failure')} from this job: ${quote(own)}`
          }
        ]
      }
      if (shared.length > 0) {
        const others = [...new Set(shared.flatMap((t) => t.to.jobIds))].filter((id) => id !== jobId)
        const who = ['this job', ...(others.length ? others : ['an edit made before or after it'])]
        const what = `${count(shared.length, 'new failure')} from ${who.join(' or ')}`
        return [jobId, { name, ...unclear(`${what}: ${quote(shared.map((t) => t.f))}`) }]
      }
      if (untraced.length > 0 || unseen > 0) {
        const n = untraced.length + unseen
        const detail = untraced.length ? `: ${quote(untraced)}` : ''
        const what = `${count(n, 'new failure')} not traced to any delegate`
        return [jobId, { name, ...unclear(`${what}${detail}`) }]
      }
      const blamed = [...new Set(traced.flatMap((t) => t.to.jobIds))].join(', ')
      return [jobId, { name, passed: true, summary: `passed; new failures traced to ${blamed}` }]
    })
  )
}

/**
 * Each job's own gates for one finished check run. `others` are jobs that also
 * wrote to the checkout but get their verdict elsewhere: a failure can be theirs.
 */
export async function gatesPerJob(
  dir: string,
  results: readonly CheckResult[],
  jobs: readonly GateJob[],
  others: readonly GateJob[] = []
): Promise<Map<string, SteeringGate[]>> {
  const writers = [...others, ...jobs].sort((a, b) => a.startedAt - b.startedAt)
  const tracer = new FailureTracer(dir, writers)
  const gates = new Map<string, SteeringGate[]>(jobs.map((j) => [j.jobId, []]))
  for (const result of results) {
    for (const [jobId, gate] of await judge(result, jobs, tracer)) {
      gates.get(jobId)?.push({ ...gate, dir })
    }
  }
  return gates
}
