import { describe, expect, it } from 'vitest'
import { DEFAULT_RESERVE_MIB, planDiskBudget } from '../catalog/budget'
import type { DiskPlanInput } from '../catalog/budget'

const GiB = 1024 ** 3

function plan(over: Partial<DiskPlanInput>): ReturnType<typeof planDiskBudget> {
  return planDiskBudget({ budgetMiB: 0, reserveMiB: 0, managedBytes: 0, evictable: [], ...over })
}

describe('planDiskBudget', () => {
  it('is ok with no limits set, even for a huge candidate', () => {
    const result = plan({ candidateBytes: 900 * GiB, freeBytes: 1 })
    expect(result.ok).toBe(true)
  })

  it('checks the candidate against the budget room', () => {
    const ok = plan({
      budgetMiB: 10240,
      freeBytes: 100 * GiB,
      managedBytes: 6 * GiB,
      candidateBytes: 4 * GiB
    })
    expect(ok.ok).toBe(true)

    const over = plan({
      budgetMiB: 10240,
      freeBytes: 100 * GiB,
      managedBytes: 6 * GiB,
      candidateBytes: 4 * GiB + 1
    })
    expect(over.ok).toBe(false)
    expect(over.code).toBe('OVER_BUDGET')
    expect(over.projectedBytes).toBe(10 * GiB + 1)
  })

  it('holds a remote server to the budget alone, as its disk is out of sight', () => {
    const remote = { remote: true, budgetMiB: 10240, reserveMiB: 5120, managedBytes: 6 * GiB }
    const ok = plan({ ...remote, candidateBytes: 4 * GiB })
    expect(ok).toMatchObject({ ok: true, maxBytes: 4 * GiB })
    expect(ok.reserveBytes).toBeUndefined()
    expect(plan({ ...remote, candidateBytes: 5 * GiB }).code).toBe('OVER_BUDGET')
    expect(plan({ remote: true, reserveMiB: 5120, candidateBytes: 900 * GiB }).ok).toBe(true)
  })

  it('counts pendingBytes against the budget room', () => {
    const result = plan({
      budgetMiB: 10240,
      freeBytes: 100 * GiB,
      managedBytes: 6 * GiB,
      candidateBytes: 4 * GiB,
      pendingBytes: 1 * GiB
    })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('OVER_BUDGET')
  })

  it('turns on the default reserve when a budget is set', () => {
    const under = plan({
      budgetMiB: 102400,
      freeBytes: 8 * GiB,
      candidateBytes: 4 * GiB
    })
    expect(under.ok).toBe(false)
    expect(under.code).toBe('UNDER_RESERVE')

    const ok = plan({
      budgetMiB: 102400,
      reserveMiB: 1024,
      freeBytes: 8 * GiB,
      candidateBytes: 4 * GiB
    })
    expect(ok.ok).toBe(true)
  })

  it('treats an unknown size as wanted against the limits', () => {
    const ok = plan({ budgetMiB: 10240, managedBytes: 6 * GiB, freeBytes: 100 * GiB })
    expect(ok.ok).toBe(true)
    expect(ok.maxBytes).toBe(4 * GiB)

    const over = plan({ budgetMiB: 10240, managedBytes: 10 * GiB, freeBytes: 100 * GiB })
    expect(over.ok).toBe(false)
    expect(over.code).toBe('OVER_BUDGET')
  })

  it('takes the smaller of the budget room and the disk room as maxBytes', () => {
    const result = plan({
      budgetMiB: 102400,
      reserveMiB: 1024,
      freeBytes: 3 * GiB,
      candidateBytes: 0
    })
    expect(result.ok).toBe(true)
    expect(result.maxBytes).toBe(2 * GiB)
  })

  it('reports DISK_UNKNOWN when freeBytes is unknown', () => {
    const result = plan({ budgetMiB: 10240 })
    expect(result.ok).toBe(false)
    expect(result.code).toBe('DISK_UNKNOWN')
  })

  it('returns evictable largest first and leaves the input array unchanged', () => {
    const evictable = [
      { model: 'small', sizeBytes: 1 * GiB },
      { model: 'big', sizeBytes: 9 * GiB },
      { model: 'mid', sizeBytes: 5 * GiB }
    ]
    const result = plan({ budgetMiB: 10240, evictable })
    expect(result.evictable.map((c) => c.model)).toEqual(['big', 'mid', 'small'])
    expect(evictable.map((c) => c.model)).toEqual(['small', 'big', 'mid'])
  })
})

describe('DEFAULT_RESERVE_MIB', () => {
  it('is the free space kept when a budget is set and no reserve is', () => {
    expect(DEFAULT_RESERVE_MIB).toBe(5120)
  })
})
