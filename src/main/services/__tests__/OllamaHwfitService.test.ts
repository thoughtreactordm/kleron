import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  /** What each command line prints, by its start. Anything else fails, as a missing tool does. */
  tools: {} as Record<string, string>,
  ran: [] as string[],
  /** Files under /sys/class/drm, such as "card1/device/mem_info_vram_total". */
  sysfs: {} as Record<string, string>,
  loadedMock: vi.fn(),
  modelsMock: vi.fn(),
  probeMock: vi.fn(),
  settings: {} as Record<string, unknown>
}))

vi.mock('../../platform/process', () => ({
  execFile: (
    cmd: string,
    args: string[],
    _opts: unknown,
    cb: (e: Error | null, r: unknown) => void
  ): void => {
    const line = [cmd, ...args].join(' ')
    h.ran.push(line)
    const known = Object.keys(h.tools).find((start) => line.startsWith(start))
    if (known === undefined) cb(new Error('ENOENT'), null)
    else cb(null, { stdout: h.tools[known], stderr: '' })
  }
}))

vi.mock('node:fs/promises', async (original) => ({
  ...(await original<typeof import('node:fs/promises')>()),
  readdir: async (): Promise<string[]> => [
    ...new Set(Object.keys(h.sysfs).map((file) => file.split('/')[0]))
  ],
  readFile: async (file: string): Promise<string> => {
    const text = h.sysfs[String(file).replace('/sys/class/drm/', '')]
    if (text === undefined) throw new Error('ENOENT')
    return text
  }
}))

vi.mock('../OllamaService', () => ({
  ollamaService: {
    listLoadedModels: h.loadedMock,
    listModels: h.modelsMock,
    probeModel: h.probeMock
  }
}))

vi.mock('../SettingsService', () => ({
  settingsService: { get: (key: string): unknown => h.settings[key] }
}))

vi.mock('../../diagnostics/record', () => ({ recordDiagnostic: vi.fn() }))

vi.mock('../ollamaPolicy', () => ({
  isModelLoadable: (name: string): boolean => name !== 'held:1b'
}))

import { ollamaHwfitService, resetIdleGpuMemory } from '../OllamaHwfitService'

const REMOTE = 'http://10.0.0.2:11434'
const realPlatform = process.platform

function onPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

describe('OllamaHwfitService', () => {
  beforeEach((): void => {
    onPlatform('win32')
    vi.stubEnv('OLLAMA_KV_CACHE_TYPE', '')
    vi.stubEnv('OLLAMA_MAX_LOADED_MODELS', '')
    h.tools = { 'nvidia-smi': 'RTX 5080, 16384, 10240\n' }
    h.ran = []
    h.sysfs = {}
    h.settings = { 'ollama.enabled': true }
    resetIdleGpuMemory()
    h.loadedMock.mockReset().mockResolvedValue([])
    h.modelsMock.mockReset().mockResolvedValue([])
    h.probeMock.mockReset().mockResolvedValue({ tools: true })
  })

  afterEach((): void => {
    onPlatform(realPlatform)
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  describe('probeMachineForModels()', () => {
    it('counts memory held by loaded models as free (10240)', async (): Promise<void> => {
      h.loadedMock.mockResolvedValue([{ name: 'a', size: 0, sizeVram: 4 * 1024 ** 3 }])
      const m = await ollamaHwfitService.probeMachineForModels()
      expect(m.vramFreeMiB).toBe(10240)
    })

    describe('with a model whose memory Ollama under-reports', () => {
      // gemma4:e4b on an RTX 5080: 4,871 MiB really used, 484 reported.
      const free = (mib: number): void => {
        h.tools = { 'nvidia-smi': `RTX 5080, 16303, ${16303 - mib}\n` }
      }
      const load = (): void => {
        free(9485)
        const held = 484 * 1024 ** 2
        h.loadedMock.mockResolvedValue([{ name: 'gemma4:e4b', size: held, sizeVram: held }])
        h.modelsMock.mockResolvedValue([{ name: 'gemma4:e4b', size: 6278 * 1024 ** 2 }])
      }

      it('uses the free memory seen before it was loaded', async (): Promise<void> => {
        free(14356)
        await ollamaHwfitService.probeMachineForModels()
        load()
        const m = await ollamaHwfitService.probeMachineForModels()
        expect(m.vramFreeMiB).toBe(14356)
        expect(m.warnings).toEqual([])
      })

      it('says the figure is too low when it never saw the GPU idle', async (): Promise<void> => {
        load()
        const m = await ollamaHwfitService.probeMachineForModels()
        expect(m.vramFreeMiB).toBe(9969)
        expect(m.warnings.join()).toMatch(/too low/)
      })

      it('trusts a model that is partly in main memory', async (): Promise<void> => {
        load()
        h.loadedMock.mockResolvedValue([
          { name: 'gemma4:e4b', size: 6000 * 1024 ** 2, sizeVram: 484 * 1024 ** 2 }
        ])
        expect((await ollamaHwfitService.probeMachineForModels()).warnings).toEqual([])
      })
    })

    it('never lets free exceed total (16384)', async (): Promise<void> => {
      h.tools = { 'nvidia-smi': 'RTX 5080, 16384, 10072\n' }
      h.loadedMock.mockResolvedValue([{ name: 'a', size: 0, sizeVram: 100 * 1024 ** 3 }])
      const m = await ollamaHwfitService.probeMachineForModels()
      expect(m.vramFreeMiB).toBe(16384)
    })

    it.each(['win32', 'linux', 'darwin'] as const)(
      'says on %s what it tried when nothing answers',
      async (platform): Promise<void> => {
        onPlatform(platform)
        h.tools = {}
        const m = await ollamaHwfitService.probeMachineForModels()
        expect(m.vramTotalMiB).toBeUndefined()
        const tried = platform === 'darwin' ? /system_profiler/ : /nvidia-smi/
        expect(m.warnings.join()).toMatch(tried)
      }
    )

    it('manual 8192: total=free=8192, warning /GPU memory you set/', async (): Promise<void> => {
      h.settings = { 'ollama.enabled': true, 'ollama.hwfit.manualVramMiB': 8192 }
      const m = await ollamaHwfitService.probeMachineForModels()
      expect(m.vramTotalMiB).toBe(8192)
      expect(m.vramFreeMiB).toBe(8192)
      expect(m.warnings.some((w: string): boolean => /GPU memory you set/.test(w))).toBe(true)
    })
  })

  describe('on another machine', () => {
    beforeEach((): void => {
      h.settings['ollama.baseUrl'] = REMOTE
      h.loadedMock.mockResolvedValue([{ name: 'a', size: 0, sizeVram: 40 * 1024 ** 3 }])
      vi.stubEnv('OLLAMA_KV_CACHE_TYPE', 'q8_0')
    })

    it('reads nothing of this machine and says how to go on', async (): Promise<void> => {
      const m = await ollamaHwfitService.probeMachineForModels()
      expect(h.ran).toEqual([])
      expect(h.loadedMock).not.toHaveBeenCalled()
      expect(m).toEqual({ remote: true, os: 'remote', warnings: [expect.any(String)] })
      expect(m.warnings[0]).toMatch(/another machine.*GPU Memory Override.*run an evaluation/)
    })

    it('uses the memory set by hand as it is', async (): Promise<void> => {
      h.settings['ollama.hwfit.manualVramMiB'] = 24576
      const m = await ollamaHwfitService.probeMachineForModels()
      expect(m).toMatchObject({ remote: true, vramTotalMiB: 24576, vramFreeMiB: 24576 })
      expect(m.ramTotalMiB).toBeUndefined()
      expect(h.ran).toEqual([])
    })

    it('leaves out this machine while local models are off, too', async (): Promise<void> => {
      h.settings['ollama.enabled'] = false
      await ollamaHwfitService.recommend()
      expect(h.ran).toEqual([])
    })
  })

  describe('each platform', () => {
    const amdSmi = {
      'amd-smi static': '[{"gpu":0,"asic":{"market_name":"AMD Radeon RX 9070 XT"}}]',
      'amd-smi metric':
        '[{"gpu":0,"mem_usage":{"total_vram":{"value":16304,"unit":"MB"},"used_vram":{"value":304,"unit":"MB"}}}]'
    }
    const sysfs = {
      'card1/device/mem_info_vram_total': '17163091968\n',
      'card1/device/mem_info_vram_used': '0\n',
      'card1-DP-1/device/mem_info_vram_total': '17163091968\n'
    }

    it('macOS: the wired limit of unified memory, without nvidia-smi', async (): Promise<void> => {
      onPlatform('darwin')
      h.tools = {
        'sysctl -n hw.memsize': '68719476736\n',
        'sysctl -n iogpu.wired_limit_mb': '0\n',
        'system_profiler SPDisplaysDataType -json':
          '{"SPDisplaysDataType":[{"sppci_model":"Apple M4 Pro"}]}'
      }
      expect(await ollamaHwfitService.probeMachine()).toMatchObject({
        gpuName: 'Apple M4 Pro',
        vramTotalMiB: 49152,
        memoryArchitecture: 'unified',
        warnings: []
      })
      expect(h.ran.some((line) => line.startsWith('nvidia-smi'))).toBe(false)
    })

    it('Linux: amd-smi, then rocm-smi, then sysfs', async (): Promise<void> => {
      onPlatform('linux')
      h.sysfs = sysfs
      h.tools = { ...amdSmi, 'rocm-smi': '{}' }
      const smi = await ollamaHwfitService.probeMachine()
      expect(smi).toMatchObject({ gpuName: 'AMD Radeon RX 9070 XT', vramFreeMiB: 16000 })
      expect(h.ran.some((line) => line.startsWith('rocm-smi'))).toBe(false)

      h.tools = {
        'rocm-smi':
          '{"card0":{"VRAM Total Memory (B)":"17163091968","Card Series":"Radeon RX 9070"}}'
      }
      expect((await ollamaHwfitService.probeMachine()).gpuName).toBe('Radeon RX 9070')

      h.tools = {}
      const bare = await ollamaHwfitService.probeMachine()
      expect(bare).toMatchObject({ gpuName: 'AMD GPU', vramTotalMiB: 16368 })
      expect(bare.gpus).toHaveLength(1)
    })

    it('Windows: the registry, only without an NVIDIA card', async (): Promise<void> => {
      h.tools['powershell.exe'] = '[{"name":"AMD Radeon RX 7900 XTX","bytes":"25753026560"}]'
      expect((await ollamaHwfitService.probeMachine()).gpuName).toBe('RTX 5080')
      delete h.tools['nvidia-smi']
      expect(await ollamaHwfitService.probeMachine()).toMatchObject({
        gpuName: 'AMD Radeon RX 7900 XTX',
        vramTotalMiB: 24560
      })
      const encoded = h.ran.at(-1)?.split(' ').at(-1) ?? ''
      const script = Buffer.from(encoded, 'base64').toString('utf16le')
      expect(script).toContain("'HardwareInformation.qwMemorySize'")
      expect(script).toContain('$control\\Control\\Class\\$driver')
    })
  })

  it('reads the cache quantization of a local Ollama', async (): Promise<void> => {
    expect(await ollamaHwfitService.probeMachine()).not.toHaveProperty('kvQuant')
    vi.stubEnv('OLLAMA_KV_CACHE_TYPE', 'q8_0')
    expect((await ollamaHwfitService.probeMachine()).kvQuant).toBe('q8_0')
  })

  it.each([
    ['1', 1],
    ['0', undefined],
    ['many', undefined]
  ])('reads OLLAMA_MAX_LOADED_MODELS=%s', async (value, expected): Promise<void> => {
    vi.stubEnv('OLLAMA_MAX_LOADED_MODELS', value)
    expect((await ollamaHwfitService.probeMachine()).maxLoadedModels).toBe(expected)
  })

  describe('recommend()', () => {
    it('omits held:1b, includes ok:1b', async (): Promise<void> => {
      h.modelsMock.mockResolvedValue([
        { name: 'held:1b', size: 1e9 },
        { name: 'ok:1b', size: 1e9 }
      ])
      h.probeMock.mockResolvedValue({ tools: true })
      const rec = await ollamaHwfitService.recommend()
      const fits = rec.fits as unknown as Array<{ model: string }>
      expect(fits.some((f: { model: string }): boolean => f.model === 'held:1b')).toBe(false)
      expect(fits.some((f: { model: string }): boolean => f.model === 'ok:1b')).toBe(true)
    })

    it('disabled: no listModels or execFile calls', async (): Promise<void> => {
      h.settings = { 'ollama.enabled': false }
      await ollamaHwfitService.recommend()
      expect(h.modelsMock).not.toHaveBeenCalled()
      expect(h.ran).toEqual([])
    })
  })
})
