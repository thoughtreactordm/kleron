# Speech Tools — Phase 2 Handoff

> Continuation doc for a fresh session. Phase 1 (Piper TTS) is **complete and verified**, including real audio playback in the running dev app. This doc captures exactly where things stand and what Phase 2 entails.

## Phase 2 — shipped (branch `m3/speech-stt-whisper`, commit `09f40c2`)

**Key plan divergence (decided this session):** whisper.cpp publishes a prebuilt
CLI only for Windows; Linux/macOS have none. Combined with `publish.url` still
being the placeholder `example.com` (no real host to serve a binary manifest),
the "download the binary on demand" plan was not buildable-to-working. Decision
(user-approved): **bundle whisper-cli like Piper** — the on-demand download is
the *model* (Hugging Face GGML), not the binary.

- `scripts/fetch-whisper.cjs` — builds a static whisper-cli from pinned source
  (CMake, `BUILD_SHARED_LIBS=OFF`, `GGML_OPENMP=OFF`) on linux/darwin; uses the
  official prebuilt zip on win32. Output → `resources/whisper/<platform>-<arch>/`
  (gitignored). Pinned `v1.8.6`. **macOS/Windows must be built on a host of that
  OS (CI matrix item, same as Piper).** Linux binary verified building + end-to-
  end transcribing the JFK sample.
- Backend: `whisperModels.ts` (6 models tiny/base/small ±`.en`, SHA256-pinned),
  `whisperPaths.ts`, `WhisperModelInstaller.ts` (atomic temp→rename, SHA-verify,
  progress, in-flight dedup, modelPath escape hatch), `WhisperSttProvider.ts`.
- IPC/preload: `speech:transcribe` / `transcribeAbort` / `ensureWhisper` +
  `speech:whisperInstallProgress`; preload `speechTranscribe`/`speechTranscribeAbort`/
  `speechEnsureWhisper`/`onWhisperInstallProgress`.
- Settings: STT keys **were added** (NOT pre-existing as the original draft
  assumed) — `stt.enabled/provider/language/model/binaryPath/modelPath`. No
  `installStatus` key — install state is derived at runtime (file on disk is the
  source of truth). Full STT UI in `SettingsChat.vue` incl. model download button.
- Renderer: `utils/wavEncoder.ts` (Web Audio → 16k mono 16-bit WAV),
  `useAudioRecorder.ts`, `useSpeechToText.ts` (module singleton, sink pattern).
  Mic button in `Chat.vue` `#trailing`; transcript inserted, never auto-sent.
- Commands/shortcuts: `chat:toggle-dictation` (ctrl+alt+d), `chat:download-stt-model`.
- Packaging: `extraResources` per OS, afterPack chmod, `fetch:whisper` build hook.
- **Microphone permission handler** added to the main window session
  (`WindowManager.ts`) — without it Electron silently blocks getUserMedia.

**Note:** dictation is **click-to-toggle** (button + ctrl+alt+d), not literal
press-and-hold — explicit start/stop, no always-listening, which satisfies the
charter's intent more ergonomically than key-hold.

**Verified:** typecheck clean; lint at exact baseline (37/5, zero added);
`electron-vite build` bundles all targets; whisper-cli builds + transcribes the
JFK sample with the provider's exact args.

**Not yet verified (carry forward):** live mic→transcript round-trip in the
running dev app (needs a human at the mic); macOS/Windows binaries (CI matrix).

---
*Original Phase 2 plan (below) — kept for reference.*

## TL;DR

- **Plan of record:** multiplatform-first speech (TTS + STT). Phase 1 = Piper TTS (done). **Phase 2 = whisper.cpp download + mic + dictation.** Phase 3 = polish/auto-speak/voice enumeration UI.
- **User decisions (locked):** bundle Piper; **download whisper.cpp on demand**; defer cloud (`'openai'` reserved in the type union only); first ship was skeleton + Piper TTS.
- **Architecture:** mirror the Ollama precedent (main `SpeechService` → `speechHandlers` IPC → flat preload methods → `useSpeech` composable) and the node-pty native-binary packaging precedent.
- Full original plan lives at `/home/michael/.claude/plans/conversation-history-user-context-1-shiny-sparkle.md` and the charter at `docs/speech/speech_tools.md`.

## Phase 1 — shipped (do not redo)

**Created**
- `src/shared/speech/types.ts` — provider abstraction (`TtsProviderId`/`SttProviderId` with `'openai'` reserved, capabilities, synthesize/transcribe shapes, `MainTtsProvider`/`MainSttProvider` interfaces).
- `src/main/services/speech/SpeechService.ts` — singleton; `procs`/`tempFiles` maps; `synthesize`/`abortSynthesize`/`listTtsVoices`; startup temp sweep.
- `src/main/services/speech/PiperTtsProvider.ts` — spawns Piper (`--model`/`--config`/`--espeak_data`/`--length_scale`/`--output_file`, text via stdin, `LD_LIBRARY_PATH` set), rate→`length_scale`, returns WAV bytes, per-`id` abort.
- `src/main/services/speech/piperPaths.ts` — dev vs packaged resolution, **espeak-data validation**, exec-bit self-heal, `LD_/DYLD_LIBRARY_PATH`.
- `src/main/services/speech/errors.ts` — error taxonomy (`BINARY_NOT_FOUND`, `ESPEAK_DATA_MISSING`, `MODEL_NOT_FOUND`, `WHISPER_NOT_INSTALLED`, `MIC_UNAVAILABLE`, `UNSUPPORTED_FORMAT`, `SPAWN_FAILED`, `DOWNLOAD_FAILED`, `CHECKSUM_MISMATCH`, `ABORTED`, `UNKNOWN`).
- `src/main/ipc/speechHandlers.ts` — `registerSpeechHandlers()`, `speech:` channels.
- `src/renderer/src/composables/useSpeech.ts` — single routing seam (system Web Speech vs Piper IPC), shared speaking-state, `HTMLAudioElement` playback, automatic system fallback, `speakableText()`.
- `scripts/fetch-piper.cjs` — SHA-pinned per-platform Piper + voice fetch into gitignored `resources/`.

**Modified**
- `electron-builder.yml` (per-platform `extraResources` for Piper + voices), `scripts/electron-builder-after-pack.cjs` (chmod Piper on darwin+linux), `src/main/index.ts` (`registerSpeechHandlers()` + temp sweep), preload `index.ts`/`index.d.ts` (`speechSynthesize`/`speechSynthesizeAbort`/`speechListVoices`), settings `types.ts`/`defaults.ts`/`metadata.ts` + `SettingsChat.vue` (TTS + master keys), `AgentMessage.vue` (Speak/Stop hover controls), `commands.ts`/`shortcuts.ts`/`useAgentCommands.ts`/`App.vue` (palette + shortcuts), `package.json` (fetch-piper prebuild), `.gitignore`.

### Phase 1 post-ship bug fixes (already applied this session)
1. **`chat.speech.tts.rate: expected number`** — `USlider` emits `[value]`; the `SettingsChat.vue` setter now unwraps `Array.isArray(v) ? v[0] : v`.
2. **`<SelectItem>` empty-string value** — "Default" voice option now uses a `DEFAULT_VOICE = '__default__'` sentinel mapped to/from stored `''`.
3. **CSP blocked `blob:` audio** — added `media-src 'self' blob:` to the `<meta>` CSP in `src/renderer/index.html`. (CSP is meta-tag only; no main-process header overrides it. Requires a hard reload to take effect.)

### Verified
- `npm run typecheck` clean; `npm run lint` at exact pre-existing baseline (37 errors/5 warnings, all in untouched files; zero added); `npx electron-vite build` bundles all three targets.
- `fetch-piper.cjs` runs end-to-end on Linux; real Piper synthesis produced a valid 186KB 16-bit mono 22050Hz WAV using the exact args `PiperTtsProvider` uses.
- **Speak/Stop confirmed working in the running dev app** (audio plays, Stop halts).

### Known follow-ups carried forward
- **macOS + Windows Piper tarball SHA256 pins are blank** in `scripts/fetch-piper.cjs` — a CI host of each OS must run the script (it prints the digest) and fill them. Linux tarball + both voice files are pinned. **Treat as a CI matrix item.**
- Cross-OS packaged smoke test (Win/Mac) not yet run — Linux only.
- Phase 1 work is **uncommitted** (see `git status`). Decide whether to commit Phase 1 before starting Phase 2.

## Phase 2 — to build (whisper.cpp download + mic + dictation)

**Create**
- `src/main/services/speech/WhisperInstaller.ts` — target `app.getPath('userData')/speech/whisper/<pinned-version>/`. Atomic install (download → SHA256 verify → chmod → temp→rename). Progress streamed to renderer like Ollama tokens (`speech:whisperInstallProgress` + preload `onWhisperInstallProgress` unsubscribe fn). `ensureInstalled()` idempotent gate before every transcription. **Binaries via a JSON manifest on the existing `publish.url` update server** (`{version,platform,arch}→{url,sha256}`) so broken upstream assets are fixable without an app release. No build-from-source at runtime. Escape hatch: `chat.speech.stt.binaryPath`/`modelPath` settings checked first.
- `src/main/services/speech/providers/WhisperSttProvider.ts` — `transcribe(id, opts)`/`abort(id)`/`ensureReady()`; spawns `whisper-cli --file <wav> --model <ggml> --output-txt`.
- `src/renderer/src/composables/useAudioRecorder.ts` — `getUserMedia({audio:true})` + `MediaRecorder` (press-and-hold).
- `src/renderer/src/utils/wavEncoder.ts` — `Blob`→`decodeAudioData`→resample to 16 kHz mono via `OfflineAudioContext`→16-bit PCM WAV (~40 lines, no deps). **All audio format work stays in renderer Web Audio — zero native ffmpeg, identical across OSes.**
- whisper manifest JSON hosted on the `publish.url` server.

**Modify**
- `SpeechService.ts` — add `transcribe`/`abortTranscribe`/`ensureWhisperInstalled`.
- `speechHandlers.ts` + preload — `speechTranscribe`, `speechTranscribeAbort`, `speechEnsureWhisper`, `onWhisperInstallProgress`.
- `src/renderer/src/components/panels/chat/Chat.vue` — mic button in `UChatPrompt #trailing`; transcript inserts into the prompt `input` ref with **no auto-send**; install-progress UI. **(Confirm `UChatPrompt` slot API via the `nuxt-ui-remote` MCP before wiring.)**
- Settings four-file (`types`/`defaults`/`metadata`/`SettingsChat.vue`) — STT keys already exist in schema (`stt.enabled`, `stt.provider`, `stt.language`, `stt.model`, `stt.binaryPath`, `stt.modelPath`, `stt.installStatus`); surface the missing STT controls in `SettingsChat.vue` (none rendered yet — this is the "no STT UI" the user noticed).
- `shortcuts.ts` (`chat.speech.dictate` push-to-talk), `CommandPalette.vue` ("Start dictation", "Download speech-to-text model").

**STT flow:** renderer WAV bytes → `speech:transcribe` IPC → main writes `os.tmpdir()/allurbase-speech/<id>.wav` → spawn whisper-cli → return text → delete temp in `finally` → insert into `Chat.vue` `input` (no auto-send).

### Phase 2 acceptance
First dictation triggers idempotent SHA-verified download with progress UI (atomic temp→rename); push-to-talk records → 16k mono WAV in-renderer → offline transcript inserted without auto-send; user-provided `binaryPath`/`modelPath` bypasses download; mic-denied surfaces `MIC_UNAVAILABLE`; works on all 3 OSes.

## Top multiplatform risks (still apply)
1. whisper.cpp prebuilt coverage is uneven per OS/arch → manifest indirection + user-path escape hatch; no runtime build-from-source.
2. Piper `espeak-ng-data/` + exec bit lost in packaging / macOS Gatekeeper → `extraResources` verbatim copy, resolver validates + `--espeak_data`, afterPack chmod, `*_LIBRARY_PATH`.
3. Audio codec divergence → all decode/resample/WAV-encode in renderer Web Audio; main only writes pre-formatted 16k mono WAV.

## Start-here checklist for the fresh session
1. Read this doc + `docs/speech/speech_tools.md` (charter) + the plan file linked above.
2. Read the Ollama precedent (`OllamaService.ts`, `ollamaHandlers.ts`, `useOllama.ts`) and the existing `SpeechService.ts`/`speechHandlers.ts`/`useSpeech.ts` to match patterns.
3. Decide: commit Phase 1 first (recommended) before branching Phase 2 (`m3/<phase>-speech-stt` per branch convention).
4. Build Phase 2 backend-first (installer → provider → service → IPC → preload), then renderer (recorder → wavEncoder → Chat.vue mic + Settings STT controls).
5. Confirm `UChatPrompt` slot API via `nuxt-ui-remote` MCP before wiring the mic.
6. Finish with `npm run lint && npm run typecheck` back to baseline.
