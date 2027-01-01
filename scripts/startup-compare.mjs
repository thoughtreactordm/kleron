/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */

/** Below this a difference is timer and scheduler noise, whatever its percentage. */
const MIN_DIFFERENCE_MS = 50

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

/**
 * The metrics where `after` is slower than `before` by more than `thresholdPercent`. The fastest
 * starts must be slower too, so one loaded run can't fail a build.
 */
export function compareStartup(before, after, thresholdPercent) {
  const slower = []
  for (const metric of Object.keys(before[0])) {
    const old = before.map((s) => s[metric])
    const now = after.map((s) => s[metric])
    const limit = 1 + thresholdPercent / 100
    const [a, b] = [median(old), median(now)]
    const medianSlower = b > a * limit && b - a >= MIN_DIFFERENCE_MS
    if (!medianSlower || Math.min(...now) <= Math.min(...old) * limit) continue
    slower.push({ metric, before: a, after: b, percent: Math.round((b / a - 1) * 100) })
  }
  return slower
}
