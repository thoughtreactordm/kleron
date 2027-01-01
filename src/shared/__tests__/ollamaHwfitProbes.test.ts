import { describe, expect, it } from 'vitest'
import {
  computeHwfitFits,
  estimateKvMiB,
  isIntegratedGpu,
  kvQuantOf,
  parseAmdSmiJson,
  parseAppleGpu,
  parseDrmVram,
  parseNvidiaSmiCsv,
  parseRocmSmiJson,
  parseWindowsAdapters,
  recommendHwfit,
  type HwfitMachine,
  type HwfitModelFacts
} from '../ollamaHwfit'

const GIB = 1024 ** 3
const RAM = 32768

describe('parseNvidiaSmiCsv', () => {
  it('keeps the plain name and memory of a single card', () => {
    expect(parseNvidiaSmiCsv('NVIDIA GeForce RTX 5080, 16303, 770\r\n')).toEqual({
      gpuName: 'NVIDIA GeForce RTX 5080',
      vramTotalMiB: 16303,
      vramFreeMiB: 15533,
      memoryArchitecture: 'discrete',
      gpus: [{ name: 'NVIDIA GeForce RTX 5080', vramTotalMiB: 16303, vramFreeMiB: 15533 }]
    })
  })

  it('adds up identical cards and counts them in the name', () => {
    const parsed = parseNvidiaSmiCsv(
      'NVIDIA GeForce RTX 3090, 24576, 1000\nNVIDIA GeForce RTX 3090, 24576, 10\n'
    )
    expect(parsed).toMatchObject({
      gpuName: '2x NVIDIA GeForce RTX 3090',
      vramTotalMiB: 49152,
      vramFreeMiB: 48142
    })
    expect(parsed?.gpus).toHaveLength(2)
  })

  it('names each kind of card in a mixed machine', () => {
    const csv = 'RTX 5080, 16303, 770\nRTX 4070, 12282, 100\nRTX 4070, 12282, 100\n'
    expect(parseNvidiaSmiCsv(csv)?.gpuName).toBe('RTX 5080 + 2x RTX 4070')
  })

  it('skips rows without readable memory', () => {
    expect(parseNvidiaSmiCsv('NVIDIA GB10, [N/A], [N/A]\n')).toBeNull()
  })
})

describe('parseAppleGpu', () => {
  const display = JSON.stringify({
    SPDisplaysDataType: [
      {
        _name: 'Apple M4 Max',
        sppci_cores: '40',
        sppci_model: 'Apple M4 Max',
        spdisplays_vendor: 'sppci_vendor_Apple'
      }
    ]
  })

  it('uses the wired limit when one is set', () => {
    expect(parseAppleGpu('68719476736\n', '57344\n', display)).toEqual({
      gpuName: 'Apple M4 Max',
      vramTotalMiB: 57344,
      memoryArchitecture: 'unified',
      gpus: [{ name: 'Apple M4 Max', vramTotalMiB: 57344 }]
    })
  })

  it.each(['0\n', '', 'unknown oid'])('falls back to 75%% of memory for a limit of %o', (limit) => {
    expect(parseAppleGpu('68719476736\n', limit, display)?.vramTotalMiB).toBe(49152)
  })

  it('still sizes the memory when the chip name is unreadable', () => {
    expect(parseAppleGpu('17179869184', '0', 'nope')).toMatchObject({
      gpuName: 'Apple GPU',
      vramTotalMiB: 12288
    })
  })

  it('is null for an Intel Mac and without a memory size', () => {
    const intel = JSON.stringify({
      SPDisplaysDataType: [{ sppci_model: 'Intel Iris Plus Graphics 655' }]
    })
    expect(parseAppleGpu('17179869184', '0', intel)).toBeNull()
    expect(parseAppleGpu('', '0', display)).toBeNull()
  })
})

describe('parseAmdSmiJson', () => {
  const asic = { gpu: 0, asic: { market_name: 'Navi 31 [Radeon RX 7900 XTX]' } }
  const mb = (value: number): { value: number; unit: string } => ({ value, unit: 'MB' })
  const memory = { gpu: 0, mem_usage: { total_vram: mb(24560), used_vram: mb(560) } }

  it.each([
    ['a plain list', [asic], [memory]],
    ['the gpu_data envelope', { gpu_data: [asic] }, { gpu_data: [memory] }]
  ])('reads %s', (_label, names, usage) => {
    expect(parseAmdSmiJson(JSON.stringify(names), JSON.stringify(usage), RAM)).toMatchObject({
      gpuName: 'Radeon RX 7900 XTX',
      vramTotalMiB: 24560,
      vramFreeMiB: 24000,
      memoryArchitecture: 'discrete'
    })
  })

  it('matches names to cards by index, and leaves an unnamed card unnamed', () => {
    const usage = [memory, { ...memory, gpu: 1 }]
    const names = [{ gpu: 1, asic: { market_name: 'AMD Radeon RX 9070 XT' } }]
    const parsed = parseAmdSmiJson(JSON.stringify(names), JSON.stringify(usage), RAM)
    expect(parsed?.gpuName).toBe('AMD GPU + AMD Radeon RX 9070 XT')
  })

  it('is null without a memory size', () => {
    const none = [{ gpu: 0, mem_usage: { total_vram: 'N/A', used_vram: 'N/A' } }]
    expect(parseAmdSmiJson('[]', JSON.stringify(none), RAM)).toBeNull()
    expect(parseAmdSmiJson('', 'amd-smi: error', RAM)).toBeNull()
  })
})

describe('parseRocmSmiJson', () => {
  it.each(['Card Series', 'Card series'])('reads bytes and "%s"', (key) => {
    const out = {
      card0: {
        'VRAM Total Memory (B)': '25753026560',
        'VRAM Total Used Memory (B)': '1073741824',
        [key]: 'AMD Radeon RX 7900 XTX'
      },
      system: { 'Driver version': '6.8' }
    }
    expect(parseRocmSmiJson(JSON.stringify(out), RAM)).toMatchObject({
      gpuName: 'AMD Radeon RX 7900 XTX',
      vramTotalMiB: 24560,
      vramFreeMiB: 23536
    })
  })
})

describe('parseDrmVram', () => {
  it('reads sysfs byte counts and skips cards without memory of their own', () => {
    const cards = [
      { total: '17163091968\n', used: '536870912\n' },
      { total: '0\n', used: '0\n' },
      { total: '', used: '' }
    ]
    expect(parseDrmVram(cards, RAM)).toEqual({
      gpuName: 'AMD GPU',
      vramTotalMiB: 16368,
      vramFreeMiB: 15856,
      memoryArchitecture: 'discrete',
      gpus: [{ name: 'AMD GPU', vramTotalMiB: 16368, vramFreeMiB: 15856 }]
    })
  })

  it('takes a small carve-out for an integrated GPU, which borrows system memory', () => {
    expect(parseDrmVram([{ total: String(GIB / 2), used: '1024' }], RAM)).toMatchObject({
      memoryArchitecture: 'unified',
      vramTotalMiB: RAM / 2
    })
  })

  it('is null when no card reports memory', () => {
    expect(parseDrmVram([], RAM)).toBeNull()
  })
})

describe('parseWindowsAdapters', () => {
  const list = (...rows: Array<[string, number]>): string =>
    JSON.stringify(rows.map(([name, bytes]) => ({ name, bytes: String(bytes) })))

  it('reads more than 4 GB of a discrete card', () => {
    expect(parseWindowsAdapters(list(['AMD Radeon RX 7900 XTX', 24 * GIB]), RAM)).toEqual({
      gpuName: 'AMD Radeon RX 7900 XTX',
      vramTotalMiB: 24576,
      memoryArchitecture: 'discrete',
      gpus: [{ name: 'AMD Radeon RX 7900 XTX', vramTotalMiB: 24576 }]
    })
  })

  it('leaves an integrated GPU out beside a real card', () => {
    const out = list(['AMD Radeon(TM) Graphics', GIB / 2], ['AMD Radeon RX 9070 XT', 16 * GIB])
    expect(parseWindowsAdapters(out, RAM)).toMatchObject({
      gpuName: 'AMD Radeon RX 9070 XT',
      vramTotalMiB: 16384
    })
  })

  it('gives a handheld half of its memory, or the share it reserved if that is more', () => {
    const ally = list(['AMD Radeon(TM) 890M Graphics', 4 * GIB])
    expect(parseWindowsAdapters(ally, 24576)).toEqual({
      gpuName: 'AMD Radeon 890M Graphics',
      vramTotalMiB: 12288,
      memoryArchitecture: 'unified',
      gpus: [{ name: 'AMD Radeon 890M Graphics', vramTotalMiB: 12288 }]
    })
    const halo = list(['AMD Radeon(TM) 8060S Graphics', 96 * GIB])
    expect(parseWindowsAdapters(halo, 32768)?.vramTotalMiB).toBe(98304)
  })

  it('accepts a single object, since PowerShell can unwrap a one-item list', () => {
    const one = JSON.stringify({ name: 'Intel(R) Arc(TM) B580 Graphics', bytes: 12 * GIB })
    expect(parseWindowsAdapters(one, RAM)?.gpuName).toBe('Intel Arc B580 Graphics')
  })

  it('is null for no output', () => {
    expect(parseWindowsAdapters('', RAM)).toBeNull()
    expect(parseWindowsAdapters('[]', RAM)).toBeNull()
  })
})

describe('isIntegratedGpu', () => {
  it.each([
    'AMD Radeon(TM) Graphics',
    'AMD Radeon 780M Graphics',
    'AMD Radeon(TM) 8060S Graphics',
    'Radeon Vega 8 Graphics',
    'Intel(R) Iris(R) Xe Graphics',
    'Intel(R) Arc(TM) Graphics',
    'Intel(R) Arc(TM) 140V GPU (16GB)',
    'Intel(R) UHD Graphics 770'
  ])('%s is integrated', (name) => {
    expect(isIntegratedGpu(name)).toBe(true)
  })

  it.each([
    'AMD Radeon RX 7600M XT',
    'AMD Radeon RX 7700S',
    'AMD Radeon Pro W7900',
    'Intel(R) Arc(TM) A770 Graphics',
    'Intel(R) Arc(TM) B580 Graphics',
    'Intel(R) Arc(TM) Pro B50 Graphics',
    'NVIDIA GeForce RTX 5080'
  ])('%s has memory of its own', (name) => {
    expect(isIntegratedGpu(name)).toBe(false)
  })
})

describe('KV cache size', () => {
  const facts = { layerCount: 32, kvHeads: 8, headDim: 128 }

  it('halves with q8_0 and quarters with q4_0', () => {
    expect(estimateKvMiB(facts, 16384, 'f16')).toBe(2048)
    expect(estimateKvMiB(facts, 16384, 'q8_0')).toBe(1024)
    expect(estimateKvMiB(facts, 16384, 'q4_0')).toBe(512)
  })

  it.each([
    ['q8_0', 'q8_0'],
    [' Q4_0 ', 'q4_0'],
    ['f16', undefined],
    ['q5_1', undefined],
    [undefined, undefined]
  ])('reads %o as %o', (value, expected) => {
    expect(kvQuantOf(value)).toBe(expected)
  })
})

describe('fits on unified and remote machines', () => {
  const model: HwfitModelFacts = { name: 'big', sizeBytes: 50 * GIB }
  const mac: HwfitMachine = {
    gpuName: 'Apple M4 Pro',
    vramTotalMiB: 36864,
    ramTotalMiB: 49152,
    memoryArchitecture: 'unified',
    os: 'darwin',
    warnings: []
  }

  it('never counts unified memory twice', () => {
    expect(computeHwfitFits(mac, [model], [8192])[0].placement).toBe('overflow')
    const pc = { ...mac, memoryArchitecture: 'discrete' as const }
    expect(computeHwfitFits(pc, [model], [8192])[0].placement).toBe('cpu')
  })

  it('never calls a model too big when the memory of the machine is unknown', () => {
    const remote: HwfitMachine = { remote: true, vramTotalMiB: 24576, os: 'remote', warnings: [] }
    expect(computeHwfitFits(remote, [model], [8192])[0].placement).toBe('cpu')
  })

  it('uses the cache quantization of the machine', () => {
    const small = { name: 's', sizeBytes: GIB, layerCount: 32, kvHeads: 8, headDim: 128 }
    const fits = computeHwfitFits({ ...mac, kvQuant: 'q8_0' }, [small], [16384])
    expect(fits[0].kvMiB).toBe(1024)
  })

  it('leaves the explaining to the remote warning', () => {
    const remote: HwfitMachine = { remote: true, os: 'remote', warnings: ['On another machine.'] }
    const { warnings, coResidency } = recommendHwfit(remote, [model])
    expect(warnings).toEqual(['On another machine.'])
    expect(coResidency.note).toMatch(/can't tell whether/)
  })
})
