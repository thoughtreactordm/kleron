# Speech Tools Charter

> Captured June 2026. This document scopes speech synthesis and speech-to-text options for allUrBase chat. It is a working charter, not a committed implementation plan.

## Product Goal

Add optional voice input and output to allUrBase chat without weakening the app's local-first posture. Speech should make the chat panel easier to use during coding sessions, while keeping sensitive project context under explicit user control.

Primary workflows:

- Speak an agent response aloud from the transcript.
- Stop or replay spoken responses.
- Dictate a chat prompt into the existing prompt box.
- Support local/offline providers where practical.
- Allow cloud providers only through explicit opt-in settings.

## Current App Fit

allUrBase is an Electron + Vue desktop app. Chat messages render through `src/renderer/src/components/chat/ChatMessageItem.vue`; the prompt composer lives in `src/renderer/src/views/Chat.vue` as a `UChatPrompt`.

There is no existing speech layer. The clean integration points are:

- Renderer-only composable for browser or OS-backed APIs.
- Main-process service plus preload IPC bridge for local binaries, native SDKs, or cloud APIs.
- Chat settings under the existing `chat.*` settings group.

The app already has a useful precedent in the Ollama integration: a main-process service, IPC handlers, preload methods, and a renderer composable.

## Provider Model

Use a provider abstraction from the beginning, even if the first implementation is small.

Candidate settings:

```ts
type SpeechTtsProvider = 'system' | 'piper' | 'openai' | 'custom'
type SpeechSttProvider = 'system' | 'whisper.cpp' | 'vosk' | 'picovoice' | 'openai' | 'custom'
```

Likely settings:

- `chat.speech.tts.enabled`
- `chat.speech.tts.provider`
- `chat.speech.tts.voice`
- `chat.speech.tts.rate`
- `chat.speech.tts.localBinaryPath`
- `chat.speech.tts.localModelPath`
- `chat.speech.stt.enabled`
- `chat.speech.stt.provider`
- `chat.speech.stt.language`
- `chat.speech.stt.localBinaryPath`
- `chat.speech.stt.localModelPath`
- `chat.speech.cloudProvider`
- `chat.speech.cloudApiKey`

Do not send transcript text or recorded audio to cloud providers unless the selected provider explicitly requires it and the user has opted in.

## Text To Speech Options

### System Speech: Web Speech API

Use `window.speechSynthesis` in the renderer. Add Speak/Stop controls to assistant messages.

Pros:

- Smallest implementation.
- No backend service or model files.
- Uses OS/browser voices.
- Good first pass for reading assistant messages aloud.

Cons:

- Voice availability varies by OS and Electron/Chromium behavior.
- Linux is especially inconsistent.
- Limited control over audio output, caching, waveform timing, and packaged voice quality.

Multiplatform assessment: the API is broadly available, but voice availability is not uniform. It is reasonable as the first provider, but not enough for a reliable cross-platform speech feature.

References:

- https://developer.mozilla.org/docs/Web/API/window/speechSynthesis
- https://developer.chrome.com/blog/web-apps-that-talk-introduction-to-the-speech-synthesis-api

### Local TTS: Piper

Run Piper from the main process, generate audio to a temp/cache file, and play it in the renderer.

Pros:

- Fully offline.
- Fast on CPU.
- Practical to package as a desktop binary.
- Predictable compared with browser/OS voices.

Cons:

- Voice quality is below premium cloud voices.
- Voice model packaging increases app size.
- Requires per-platform binary and model management.

Multiplatform assessment: good for desktop. Piper release assets cover Linux, macOS, and Windows across common architectures.

Reference:

- https://github.com/rhasspy/piper/releases

### Local TTS: ONNX / Kokoro / Sherpa-ONNX

Run a neural TTS model through ONNX Runtime or a local wrapper.

Pros:

- Higher-quality local voice potential than Piper.
- Offline.
- Better long-term path if local voice quality becomes a product differentiator.

Cons:

- More engineering than Piper.
- Native module and model packaging can be fragile in Electron.
- Performance and GPU acceleration vary by platform.

Multiplatform assessment: possible, but not as turnkey. ONNX Runtime supports Windows, Linux, and macOS, and `onnxruntime-node` has common desktop prebuilds, but the full TTS stack needs validation.

References:

- https://onnxruntime.ai/docs/reference/compatibility.html
- https://www.npmjs.com/package/onnxruntime-node

### Cloud TTS

Use OpenAI, ElevenLabs, Azure, Google, or another hosted provider.

Pros:

- Best quality-to-effort ratio.
- No local model packaging.
- Good for expressive narration and polished assistant voices.

Cons:

- Requires network and API key.
- Sends chat text to a third party.
- Adds usage cost.
- Must be opt-in for privacy reasons.

Multiplatform assessment: excellent technically, because it is HTTP plus audio playback. Product/privacy assessment depends on explicit user consent.

Reference:

- https://platform.openai.com/docs/guides/audio

## Speech To Text Options

### System Dictation

Rely on native OS dictation in the existing chat prompt.

Pros:

- Zero engineering.
- macOS Dictation and Windows Voice Typing work with normal text fields.
- No new app privacy surface.

Cons:

- Not integrated or branded.
- UX differs by OS.
- Linux support is not comparable.

Multiplatform assessment: useful baseline on macOS and Windows, not a complete allUrBase feature.

### Browser Speech Recognition: Web Speech API

Use `SpeechRecognition` / `webkitSpeechRecognition` in the renderer.

Pros:

- Smallest integrated prototype.
- Can stream interim transcripts into the prompt.

Cons:

- Browser support is weaker than speech synthesis.
- Chrome-style recognition can be server-backed; MDN notes audio may be sent to a web service and may not work offline.
- Electron/Chromium behavior is not reliable enough for a core desktop feature.

Multiplatform assessment: not dependable enough as the default provider. Keep as an experimental `system` provider at most.

References:

- https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API
- https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition

### Local STT: whisper.cpp

Record audio in the renderer, hand it to the main process, run `whisper.cpp`, and insert the transcript into the prompt.

Pros:

- Strong local/open option.
- Offline and private.
- Good accuracy across many languages.
- Desktop cross-platform is realistic.

Cons:

- Model files can be large.
- CPU performance varies.
- True low-latency streaming requires more work than batch transcription.
- Packaging hardware-accelerated builds per platform needs care.

Multiplatform assessment: best local default target. Windows, macOS, and Linux are realistic; macOS can use Metal, while Windows/Linux can use CPU or optional GPU builds.

Reference:

- https://github.com/ggml-org/whisper.cpp

### Local STT: Vosk

Use Vosk through Node, Python, or a local helper process.

Pros:

- Offline.
- Smaller models than Whisper.
- Streaming-friendly.
- Mature API ecosystem.

Cons:

- Transcription quality is generally below Whisper-class models.
- Native module packaging can be painful in Electron, especially on Windows.

Multiplatform assessment: broadly cross-platform, including desktop and mobile targets, but likely less attractive for allUrBase unless small models and streaming matter more than quality.

Reference:

- https://github.com/alphacep/vosk-api

### Local Commercial STT: Picovoice Leopard / Cheetah

Use Picovoice's on-device SDKs. Leopard is batch transcription; Cheetah is the streaming-oriented sibling.

Pros:

- Local/on-device processing.
- Strong SDK story.
- Broad platform support.
- Custom vocabulary support.
- Lower product risk than packaging open native stacks manually.

Cons:

- Proprietary.
- Requires access key and licensing review.
- Language coverage is narrower than Whisper.

Multiplatform assessment: very strong. Picovoice documents support for Windows, macOS, Linux, Android, iOS, Web, and Raspberry Pi.

Reference:

- https://picovoice.ai/docs/leopard/

### Cloud STT

Use OpenAI, Deepgram, AssemblyAI, Azure, Google, or another hosted provider.

OpenAI's current speech-to-text options include `gpt-4o-transcribe`, `gpt-4o-mini-transcribe`, `gpt-4o-transcribe-diarize`, and `whisper-1`.

Pros:

- Easiest route to high-quality transcription.
- No local model management.
- Good validation path before investing in local provider packaging.

Cons:

- Requires network and API key.
- Sends recorded audio to a third party.
- Adds usage cost.
- Privacy implications are higher than TTS because raw voice audio leaves the device.

Multiplatform assessment: excellent technically, but must be opt-in.

Reference:

- https://platform.openai.com/docs/guides/speech-to-text

## Recommended Implementation Path

### Phase 1: Speech Surface And Provider Skeleton

- Add chat speech settings under `chat.speech.*`.
- Add provider interfaces for TTS and STT.
- Add a Speak/Stop action on assistant messages.
- Add a mic button to the `UChatPrompt` footer or trailing slot.
- Add renderer recording with push-to-talk semantics.
- Preserve the existing send flow: transcription inserts text into `input`; it does not auto-send by default.

Acceptance:

- User can enable/disable speech.
- UI makes cloud/local provider status visible.
- No cloud call happens unless a cloud provider is selected and configured.

### Phase 2: System TTS And Optional Cloud STT

- Implement `speechSynthesis` TTS in the renderer.
- Add cloud STT as an opt-in provider if fast validation is valuable.
- Cache generated cloud TTS audio only if user settings permit it.

Acceptance:

- Assistant messages can be read aloud on machines with available system voices.
- Dictated audio can be transcribed through the selected cloud provider.
- Privacy copy is explicit in settings.

### Phase 3: Local STT With whisper.cpp

- Add main-process `SpeechService`.
- Add IPC for `speech:transcribe`.
- Record audio to temp files and run `whisper.cpp`.
- Support user-configured binary and model paths first.
- Consider bundled binaries/models after manual-provider validation.

Acceptance:

- User can dictate a prompt offline.
- Transcription works on at least macOS, Windows, and Linux in documented local setup.
- Failure states tell the user whether the binary, model, microphone, or audio format is the problem.

### Phase 4: Local TTS With Piper

- Add main-process `speech:synthesize`.
- Run Piper with configured model/voice.
- Return playable audio file path or bytes to the renderer.
- Cache by text hash, provider, voice, rate, and model version.

Acceptance:

- Assistant messages can be spoken offline with predictable voices.
- User can select a Piper voice/model.
- Generated files are cleaned up or cache-limited.

### Phase 5: Provider Expansion

Evaluate:

- Picovoice for commercial local STT polish.
- Vosk for lightweight streaming or small-model scenarios.
- ONNX/Kokoro for higher-quality local TTS.
- OpenAI or another provider for high-quality cloud TTS.

Provider expansion should be based on real product pressure, not speculative breadth.

## UX Notes

- Use icon buttons, not text-heavy controls, in the chat prompt and message action bar.
- Mic states should be visually distinct: idle, recording, transcribing, error.
- Push-to-talk is safer than always-listening for the first version.
- Do not auto-send transcripts by default. Let users review before sending.
- Add Stop while recording and Cancel while transcribing.
- For assistant speech, Stop should immediately cancel current playback or synthesis where possible.
- Message-level Speak should read only visible assistant text by default, not hidden reasoning/tool blocks.
- If a response contains code, speak it only when the user explicitly requests full-message reading.

## Security And Privacy

- Treat speech audio as sensitive.
- Local providers should keep audio and transcript processing on-device.
- Cloud providers require explicit opt-in and API key configuration.
- Do not retain raw microphone recordings unless a setting enables debugging or history.
- If temporary audio files are created, delete them after transcription unless caching is explicitly useful and documented.
- Avoid sending hidden context cards, file contents, or agent reasoning to TTS unless the user explicitly asks to speak the full agent-facing prompt.

## Open Questions

- Should speech settings live entirely under Chat, or become a top-level settings group once both TTS and STT exist?
- Should speech providers be project-specific, global, or both?
- Should cloud credentials use the existing settings store or a more secure credential store?
- Do we need realtime streaming transcription, or is push-to-talk batch transcription enough for the first version?
- Should local model downloads be managed by allUrBase or left as user-provided paths?
- Should voice input support terminal/command palette surfaces later, or remain chat-only?

## Recommended Defaults

Initial default posture:

- TTS provider: `system`
- STT provider: disabled
- Cloud providers: disabled
- Local STT target: `whisper.cpp`
- Local TTS target: `piper`

This gives a small first ship, a credible local roadmap, and a clear privacy boundary.
