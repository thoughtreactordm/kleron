// catalog/budget - whether a download fits the disk limits, and what could be removed to make room.
import type { DiskVerdict, EvictionCandidate } from './types'

const MIB = 1024 * 1024

/** The free space kept when a budget is set and no reserve is. */
export const DEFAULT_RESERVE_MIB = 5120

export interface DiskPlanInput {
  budgetMiB: number
  reserveMiB: number
  managedBytes: number
  /** Extra bytes the download needs. undefined: not known until the download starts. */
  candidateBytes?: number
  /** Bytes other running downloads may still take. */
  pendingBytes?: number
  freeBytes?: number
  /** Ollama runs on another machine: no free space to read, so only the budget counts. */
  remote?: boolean
  evictable: EvictionCandidate[]
}

export function formatGiB(bytes: number): string {
  return `${(bytes / (1024 * MIB)).toFixed(1)} GB`
}

export function planDiskBudget(input: DiskPlanInput): DiskVerdict {
  const budgetBytes = input.budgetMiB > 0 ? input.budgetMiB * MIB : undefined
  const wantedReserveMiB =
    input.reserveMiB > 0 ? input.reserveMiB : budgetBytes !== undefined ? DEFAULT_RESERVE_MIB : 0
  const reserveMiB = input.remote ? 0 : wantedReserveMiB
  const reserveBytes = reserveMiB > 0 ? reserveMiB * MIB : undefined
  const pending = input.pendingBytes ?? 0
  const base = {
    managedBytes: input.managedBytes,
    ...(budgetBytes !== undefined && { budgetBytes }),
    ...(reserveBytes !== undefined && { reserveBytes }),
    ...(input.freeBytes !== undefined && { freeBytes: input.freeBytes }),
    evictable: [...input.evictable].sort((a, b) => b.sizeBytes - a.sizeBytes)
  }
  if (budgetBytes === undefined && reserveBytes === undefined) return { ...base, ok: true }
  if (reserveBytes !== undefined && input.freeBytes === undefined) {
    return {
      ...base,
      ok: false,
      code: 'DISK_UNKNOWN',
      reason: "Kleron couldn't read how much disk space is free."
    }
  }
  const budgetRoom =
    budgetBytes === undefined ? Infinity : budgetBytes - input.managedBytes - pending
  const diskRoom =
    reserveBytes === undefined ? Infinity : (input.freeBytes ?? 0) - reserveBytes - pending
  const need = input.candidateBytes
  const projectedBytes = input.managedBytes + pending + (need ?? 0)
  const wanted = need ?? 1
  const shortfallBytes = Math.ceil(wanted - Math.min(budgetRoom, diskRoom))
  if (wanted > budgetRoom) {
    return {
      ...base,
      ok: false,
      code: 'OVER_BUDGET',
      projectedBytes,
      shortfallBytes,
      reason:
        need === undefined
          ? `Your ${formatGiB(budgetBytes as number)} model budget is already full.`
          : `This needs ${formatGiB(need)}, and your model budget has ${formatGiB(Math.max(0, budgetRoom))} left.`
    }
  }
  if (wanted > diskRoom) {
    return {
      ...base,
      ok: false,
      code: 'UNDER_RESERVE',
      projectedBytes,
      shortfallBytes,
      reason: `This would leave less than the ${formatGiB(reserveBytes as number)} of free disk space you keep.`
    }
  }
  return {
    ...base,
    ok: true,
    ...(need !== undefined && { projectedBytes }),
    maxBytes: Math.min(budgetRoom, diskRoom)
  }
}
