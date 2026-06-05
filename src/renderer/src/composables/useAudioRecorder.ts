// ---------------------------------------------------------------------------
// useAudioRecorder — push-and-hold microphone capture via MediaRecorder
// ---------------------------------------------------------------------------
//
// Records to whatever container the browser supports (webm/ogg/mp4); the WAV
// conversion to 16 kHz mono happens later in wavEncoder. `start()` requests the
// mic (throwing a typed MIC_UNAVAILABLE error if denied/absent) and `stop()`
// resolves the recorded Blob. One recording at a time.

import { ref, type Ref } from 'vue'

export class MicUnavailableError extends Error {
  readonly type = 'MIC_UNAVAILABLE'
  constructor(message: string) {
    super(message)
    this.name = 'MicUnavailableError'
  }
}

export interface UseAudioRecorder {
  isRecording: Ref<boolean>
  start: () => Promise<void>
  stop: () => Promise<Blob>
  cancel: () => void
}

export function useAudioRecorder(): UseAudioRecorder {
  const isRecording = ref(false)

  let recorder: MediaRecorder | null = null
  let stream: MediaStream | null = null
  let chunks: Blob[] = []

  function teardownStream(): void {
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
  }

  async function start(): Promise<void> {
    if (isRecording.value) return
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new MicUnavailableError('Microphone capture is not available in this environment')
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (err) {
      throw new MicUnavailableError(
        err instanceof Error ? err.message : 'Microphone permission was denied'
      )
    }

    chunks = []
    recorder = new MediaRecorder(stream)
    recorder.ondataavailable = (e: BlobEvent): void => {
      if (e.data.size > 0) chunks.push(e.data)
    }
    recorder.start()
    isRecording.value = true
  }

  function stop(): Promise<Blob> {
    return new Promise((resolve, reject) => {
      const rec = recorder
      if (!rec || !isRecording.value) {
        reject(new Error('Not recording'))
        return
      }
      rec.onstop = (): void => {
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' })
        teardownStream()
        recorder = null
        isRecording.value = false
        resolve(blob)
      }
      rec.stop()
    })
  }

  /** Abort without producing a transcript (discards the recording). */
  function cancel(): void {
    if (recorder && isRecording.value) {
      recorder.onstop = null
      try {
        recorder.stop()
      } catch {
        /* already stopped */
      }
    }
    teardownStream()
    recorder = null
    chunks = []
    isRecording.value = false
  }

  return { isRecording, start, stop, cancel }
}
