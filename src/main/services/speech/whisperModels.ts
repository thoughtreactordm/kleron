// ---------------------------------------------------------------------------
// Whisper model registry — the GGML models offered for on-demand download
// ---------------------------------------------------------------------------
//
// Models are NOT bundled (they range 75 MB → 488 MB); only the whisper-cli
// binary ships in the installer. The selected model downloads on demand from
// Hugging Face into the user-data dir, SHA256-verified against these pins.
// SHA256 values come from each file's Git-LFS pointer on Hugging Face.

export interface WhisperModelSpec {
  /** Settings value / stable id. */
  id: string
  /** Human-facing label for the settings dropdown. */
  label: string
  /** Hugging Face filename (`ggml-<id>.bin`). */
  file: string
  /** Approximate on-disk size, for download UI copy. */
  sizeMb: number
  /** Pinned SHA256 of the .bin (Git-LFS oid). */
  sha256: string
  /** English-only model (faster/smaller, ignores language=auto). */
  englishOnly: boolean
}

const HF_BASE = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main'

export const WHISPER_MODELS: readonly WhisperModelSpec[] = [
  {
    id: 'tiny',
    label: 'Tiny (multilingual, ~78 MB)',
    file: 'ggml-tiny.bin',
    sizeMb: 78,
    sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
    englishOnly: false
  },
  {
    id: 'tiny.en',
    label: 'Tiny — English (~78 MB)',
    file: 'ggml-tiny.en.bin',
    sizeMb: 78,
    sha256: '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f',
    englishOnly: true
  },
  {
    id: 'base',
    label: 'Base (multilingual, ~148 MB)',
    file: 'ggml-base.bin',
    sizeMb: 148,
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    englishOnly: false
  },
  {
    id: 'base.en',
    label: 'Base — English (~148 MB)',
    file: 'ggml-base.en.bin',
    sizeMb: 148,
    sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
    englishOnly: true
  },
  {
    id: 'small',
    label: 'Small (multilingual, ~488 MB)',
    file: 'ggml-small.bin',
    sizeMb: 488,
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
    englishOnly: false
  },
  {
    id: 'small.en',
    label: 'Small — English (~488 MB)',
    file: 'ggml-small.en.bin',
    sizeMb: 488,
    sha256: 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d',
    englishOnly: true
  }
]

export function getWhisperModel(id: string): WhisperModelSpec | undefined {
  return WHISPER_MODELS.find((m) => m.id === id)
}

export function whisperModelUrl(spec: WhisperModelSpec): string {
  return `${HF_BASE}/${spec.file}`
}
