// Whisper GGML models offered for on-demand download; only the whisper-cli binary ships in the
// installer. Models range from 75 MB to 488 MB, download from Hugging Face into user data, and are
// verified against the SHA256 pins, taken from each file's Git-LFS pointer.

export interface WhisperModelSpec {
  /** Settings value / stable id. */
  id: string
  /** Hugging Face filename (`ggml-<id>.bin`). */
  file: string
  /** Pinned SHA256 of the .bin (Git-LFS oid). */
  sha256: string
  /** English-only model (faster/smaller, ignores language=auto). */
  englishOnly: boolean
}

const HF_BASE = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main'

export const WHISPER_MODELS: readonly WhisperModelSpec[] = [
  {
    id: 'tiny',
    file: 'ggml-tiny.bin',
    sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
    englishOnly: false
  },
  {
    id: 'tiny.en',
    file: 'ggml-tiny.en.bin',
    sha256: '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f',
    englishOnly: true
  },
  {
    id: 'base',
    file: 'ggml-base.bin',
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    englishOnly: false
  },
  {
    id: 'base.en',
    file: 'ggml-base.en.bin',
    sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
    englishOnly: true
  },
  {
    id: 'small',
    file: 'ggml-small.bin',
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
    englishOnly: false
  },
  {
    id: 'small.en',
    file: 'ggml-small.en.bin',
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
