import { describe, expect, it } from 'vitest'
import { createKeyedSerial } from '../serialByKey'

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('createKeyedSerial', () => {
  it('runs tasks on one key one at a time, in call order', async () => {
    const run = createKeyedSerial()
    const log: string[] = []
    const task = (name: string) => async (): Promise<string> => {
      log.push(`start ${name}`)
      await tick()
      log.push(`end ${name}`)
      return name
    }
    const results = await Promise.all([run('k', task('a')), run('k', task('b'))])
    expect(results).toEqual(['a', 'b'])
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b'])
  })

  it("doesn't make different keys wait on each other", async () => {
    const run = createKeyedSerial()
    const log: string[] = []
    let release!: () => void
    const held = run('a', () => new Promise<void>((r) => (release = r)))
    await run('b', async () => log.push('b ran'))
    expect(log).toEqual(['b ran'])
    release()
    await held
  })

  it('rejects with the failed task and still runs the next one', async () => {
    const run = createKeyedSerial()
    const failed = run('k', async () => {
      throw new Error('boom')
    })
    const next = run('k', async () => 'next')
    await expect(failed).rejects.toThrow('boom')
    await expect(next).resolves.toBe('next')
  })
})
