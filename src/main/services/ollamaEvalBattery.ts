// ollamaEvalBattery - one short fixed prompt per kind of work. No prompt offers or asks for a tool.
import type { AbTaskSpec, HwfitTaskClass } from '@shared/ollamaHwfit'

export const EVAL_NUM_CTX = 8192
export const EVAL_NUM_PREDICT = 400
export const EVAL_TIMEOUT_MS = 120_000

export const EVAL_TASKS: ReadonlyArray<AbTaskSpec & { id: HwfitTaskClass }> = [
  {
    id: 'chat',
    prompt:
      'Explain in one short paragraph why the sky looks blue. Use the word "scattering" in your answer.',
    expectText: 'scattering'
  },
  {
    id: 'codingAgent',
    prompt:
      'Write a TypeScript function named sumEven that takes an array of numbers and returns the sum of the even ones. Reply with the code only.',
    expectText: 'sumEven'
  },
  {
    id: 'delegate',
    prompt:
      'Here is a log:\n10:01 start\n10:02 build ok\n10:05 test failed: timeout in billing\n10:06 stop\nName the area that failed, in one short sentence.',
    expectText: 'billing'
  }
]
