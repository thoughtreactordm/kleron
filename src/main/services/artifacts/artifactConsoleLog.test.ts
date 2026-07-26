import { afterEach, describe, expect, it } from 'vitest'
import {
  artifactConsoleLog,
  summarizeConsole,
  MAX_CONSOLE_ENTRIES,
  MAX_CONSOLE_TEXT_CHARS,
  MAX_TRACKED_ARTIFACTS,
  type ArtifactConsoleEntry
} from './artifactConsoleLog'

const ids: string[] = []

/** Register an id so the shared singleton doesn't leak state between tests. */
function useId(id: string): string {
  ids.push(id)
  return id
}

afterEach(() => {
  for (const id of ids.splice(0)) artifactConsoleLog.forget(id)
})

describe('artifactConsoleLog', () => {
  it('records and reads back an entry', () => {
    const id = useId('a1')
    artifactConsoleLog.record(id, {
      level: 'error',
      text: 'TypeError: x is not a function',
      source: 'kleron-artifact://a1/v1',
      line: 12
    })

    const { entries, dropped } = artifactConsoleLog.read(id)
    expect(dropped).toBe(0)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      level: 'error',
      text: 'TypeError: x is not a function',
      source: 'kleron-artifact://a1/v1',
      line: 12
    })
    expect(entries[0].at).toBeGreaterThan(0)
  })

  it('reads an unknown artifact as empty rather than throwing', () => {
    expect(artifactConsoleLog.read('never-seen')).toEqual({ entries: [], dropped: 0 })
  })

  it('keeps buffers separate per artifact', () => {
    const a = useId('a2')
    const b = useId('b2')
    artifactConsoleLog.record(a, { level: 'info', text: 'from a' })
    artifactConsoleLog.record(b, { level: 'info', text: 'from b' })

    expect(artifactConsoleLog.read(a).entries.map((e) => e.text)).toEqual(['from a'])
    expect(artifactConsoleLog.read(b).entries.map((e) => e.text)).toEqual(['from b'])
  })

  // The buffer is read straight into a model's context window, so a page that
  // logs in a rAF loop must not be able to grow it without bound.
  it('caps entries, keeps the newest, and reports what it dropped', () => {
    const id = useId('a3')
    for (let i = 0; i < MAX_CONSOLE_ENTRIES + 25; i++) {
      artifactConsoleLog.record(id, { level: 'info', text: `line ${i}` })
    }

    const { entries, dropped } = artifactConsoleLog.read(id)
    expect(entries).toHaveLength(MAX_CONSOLE_ENTRIES)
    expect(dropped).toBe(25)
    expect(entries[0].text).toBe('line 25')
    expect(entries.at(-1)?.text).toBe(`line ${MAX_CONSOLE_ENTRIES + 24}`)
  })

  it('truncates a single oversized entry and says so', () => {
    const id = useId('a4')
    artifactConsoleLog.record(id, { level: 'info', text: 'x'.repeat(MAX_CONSOLE_TEXT_CHARS + 500) })

    const [entry] = artifactConsoleLog.read(id).entries
    expect(entry.text).toHaveLength(MAX_CONSOLE_TEXT_CHARS + '… (truncated)'.length)
    expect(entry.text.endsWith('… (truncated)')).toBe(true)
  })

  it('omits source and line when the page did not report them', () => {
    const id = useId('a5')
    artifactConsoleLog.record(id, { level: 'error', text: 'renderer gone' })

    const [entry] = artifactConsoleLog.read(id).entries
    expect(entry).not.toHaveProperty('source')
    expect(entry).not.toHaveProperty('line')
  })

  it('clear() resets entries and the dropped counter but keeps the buffer usable', () => {
    const id = useId('a6')
    for (let i = 0; i < MAX_CONSOLE_ENTRIES + 5; i++) {
      artifactConsoleLog.record(id, { level: 'info', text: `l${i}` })
    }
    artifactConsoleLog.clear(id)
    expect(artifactConsoleLog.read(id)).toEqual({ entries: [], dropped: 0 })

    artifactConsoleLog.record(id, { level: 'info', text: 'after clear' })
    expect(artifactConsoleLog.read(id).entries.map((e) => e.text)).toEqual(['after clear'])
  })

  it('evicts the least-recently-written artifact past the tracking cap', () => {
    const first = useId('evict-0')
    artifactConsoleLog.record(first, { level: 'info', text: 'oldest' })

    // Fill the rest of the cap, then push one more artifact past it.
    for (let i = 1; i <= MAX_TRACKED_ARTIFACTS; i++) {
      artifactConsoleLog.record(useId(`evict-${i}`), { level: 'info', text: `n${i}` })
    }

    expect(artifactConsoleLog.read(first).entries).toHaveLength(0)
    expect(artifactConsoleLog.read('evict-1').entries).toHaveLength(1)
  })

  it('a re-recorded artifact is not the eviction victim', () => {
    const first = useId('keep-0')
    artifactConsoleLog.record(first, { level: 'info', text: 'oldest' })

    for (let i = 1; i < MAX_TRACKED_ARTIFACTS; i++) {
      artifactConsoleLog.record(useId(`keep-${i}`), { level: 'info', text: `n${i}` })
    }
    // Touch the oldest so `keep-1` becomes the least recently written.
    artifactConsoleLog.record(first, { level: 'info', text: 'refreshed' })
    artifactConsoleLog.record(useId('keep-overflow'), { level: 'info', text: 'last' })

    expect(artifactConsoleLog.read(first).entries).toHaveLength(2)
    expect(artifactConsoleLog.read('keep-1').entries).toHaveLength(0)
  })
})

describe('summarizeConsole', () => {
  it('counts levels and strips the timestamp the model has no use for', () => {
    const summary = summarizeConsole({
      entries: [
        { level: 'error', text: 'boom', at: 1 },
        { level: 'warning', text: 'careful', at: 2 },
        { level: 'info', text: 'hello', at: 3 },
        { level: 'debug', text: 'trace', at: 4 }
      ],
      dropped: 7
    })

    expect(summary).toMatchObject({
      errorCount: 1,
      warningCount: 1,
      totalCount: 4,
      droppedCount: 7
    })
    expect(summary.entries[0]).toEqual({ level: 'error', text: 'boom' })
  })

  // A page that logs constantly must not be able to push its one TypeError out
  // of the part of the result the model reads.
  it('lists every error ahead of the chatter, whatever the order they arrived', () => {
    const entries: ArtifactConsoleEntry[] = Array.from({ length: MAX_CONSOLE_ENTRIES }, (_, i) => ({
      level: 'info',
      text: `noise ${i}`,
      at: i
    }))
    entries.splice(3, 0, { level: 'error', text: 'the real problem', at: 3 })

    const summary = summarizeConsole({ entries, dropped: 0 })

    expect(summary.errorCount).toBe(1)
    expect(summary.entries[0]).toEqual({ level: 'error', text: 'the real problem' })
    expect(summary.entries).toHaveLength(MAX_CONSOLE_ENTRIES)
    // The backfill keeps the most recent chatter, not the oldest.
    expect(summary.entries.at(-1)?.text).toBe(`noise ${MAX_CONSOLE_ENTRIES - 1}`)
  })

  it('reports an empty page as zero counts rather than absent data', () => {
    expect(summarizeConsole({ entries: [], dropped: 0 })).toEqual({
      errorCount: 0,
      warningCount: 0,
      totalCount: 0,
      droppedCount: 0,
      entries: []
    })
  })
})
