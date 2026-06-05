// ---------------------------------------------------------------------------
// wavEncoder — recorded audio Blob → 16 kHz mono 16-bit PCM WAV bytes
// ---------------------------------------------------------------------------
//
// All audio-format work happens here in the renderer via Web Audio, so the
// main process only ever receives a ready-to-transcribe WAV — no native ffmpeg,
// identical across every OS. whisper.cpp expects 16 kHz mono PCM.

const TARGET_SAMPLE_RATE = 16000

/** Decode an arbitrary recorded Blob (webm/ogg/mp4) and resample to 16 kHz mono. */
async function decodeToMono16k(blob: Blob): Promise<Float32Array> {
  const arrayBuffer = await blob.arrayBuffer()

  // A plain AudioContext decodes whatever the browser recorded (codec-agnostic).
  const decodeCtx = new AudioContext()
  let decoded: AudioBuffer
  try {
    decoded = await decodeCtx.decodeAudioData(arrayBuffer)
  } finally {
    decodeCtx.close()
  }

  // Render through an OfflineAudioContext to resample + downmix to mono 16 kHz.
  const frames = Math.ceil((decoded.duration || 0) * TARGET_SAMPLE_RATE)
  if (frames <= 0) return new Float32Array(0)

  const offline = new OfflineAudioContext(1, frames, TARGET_SAMPLE_RATE)
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.connect(offline.destination)
  source.start()
  const rendered = await offline.startRendering()
  return rendered.getChannelData(0)
}

/** Pack mono float samples (-1..1) into a 16-bit PCM WAV byte array. */
function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytesPerSample = 2
  const dataSize = samples.length * bytesPerSample
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  const writeString = (offset: number, str: string): void => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }

  // RIFF header
  writeString(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeString(8, 'WAVE')
  // fmt chunk
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM chunk size
  view.setUint16(20, 1, true) // audio format = PCM
  view.setUint16(22, 1, true) // channels = mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * bytesPerSample, true) // byte rate
  view.setUint16(32, bytesPerSample, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  // data chunk
  writeString(36, 'data')
  view.setUint32(40, dataSize, true)

  let offset = 44
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    offset += bytesPerSample
  }

  return new Uint8Array(buffer)
}

/** Convert a recorded audio Blob into 16 kHz mono 16-bit PCM WAV bytes. */
export async function blobToWav16k(blob: Blob): Promise<Uint8Array> {
  const mono = await decodeToMono16k(blob)
  return encodeWav(mono, TARGET_SAMPLE_RATE)
}
