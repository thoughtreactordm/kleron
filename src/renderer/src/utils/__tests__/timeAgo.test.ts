import { expect, it } from 'vitest'
import { timeAgo } from '../timeAgo'

it('counts months until a full year has passed', () => {
  const daysAgo = (days: number): string => timeAgo(0, days * 24 * 60 * 60 * 1000)
  expect([359, 360, 364, 365].map(daysAgo)).toEqual(['11mo ago', '11mo ago', '11mo ago', '1y ago'])
})
