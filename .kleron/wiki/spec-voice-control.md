---
title: 'Spec: Voice Control'
created: '2026-12-27T20:00:00.000Z'
updated: '2026-12-27T20:00:00.000Z'
---
# Spec: Voice Control

**Status:** Draft, main decisions made 2026-12-27. **Target:** 0.31.0, workstream **WS74**. No cards yet.
**Mock:** Kleron artifact "Voice bar mock" (`01mawznp9n0866twazf2edz4sc-voice-bar-mock`, v3). It predates the wake word decision and still says "Kleron".
**Related:** [[accessibility-audit-2026-11]], [[spec-experience-modes]], [[spec-notifications]], [[spec-browser-panel]].

---

## 1. Why

Kleron can already turn speech into text in the chat box, but it can't act on speech. This spec adds three things:

1. **Commands:** "open the terminal", "new chat", "show numbers".
2. **Filling any field:** "put *fix login redirect* in the commit message", without clicking first.
3. **Hands-free use:** everything above without a mouse or keyboard.

Hands-free is a core requirement, not a later extra. Someone who can't use their hands must be able to finish a whole task, including confirmations.

**Not in scope:** controlling other apps, voice identification, live captions, a system-wide hotkey, and voice in popped-out windows.

## 2. What exists today

| Area | Today | Gap |
|---|---|---|
| Speech to text | `WhisperSttProvider` starts `whisper-cli` once per clip | Slow for short commands; passes no vocabulary hints |
| Speech out | Piper, through `SpeechService` | Only reads chat messages |
| Capture | `useAudioRecorder`, started and stopped by hand | Doesn't notice when you stop talking |
| Destination | One module-level sink in `useSpeechToText`; the last chat to register wins | Drops text silently with no sink; may pick the wrong chat when several spaces are mounted |
| Insertion | `insertTranscript` in `Chat.vue` appends to the end | Ignores the cursor |
| Commands | `Command.action: () => void` (`src/shared/commands.ts`) | No arguments and no result |
| Agent tools | `kleron_open_doc`, `kleron_open_card`, `kleron_open_project` | No general panel or command tool; `kleron_open_doc` broadcasts without learning the outcome |
| Browser panel | `previewInput.ts` can locate, highlight, type and submit | Finds elements by CSS selector, not by name |
| Focus | `editTarget.ts` captures, checks and restores the focused field | Used only by the edit menus |

## 3. Decisions

| # | Area | Decision |
|---|---|---|
| **V1** | Name | The feature is **Voice** everywhere in the UI. The wake word is not a brand. |
| **V2** | Wake word | Defaults to **Talisman**, kept understated. Setup leans towards choosing your own (§ 8). |
| **V3** | Two ways in | Push-to-talk by default. Hands-free is opt-in and adds an open mic with a wake word. |
| **V4** | Surface | One temporary **voice bar** under `TopMenu`. No panel. Dictation has no bar. |
| **V5** | Targeting | Fields and controls are picked from a list of real, visible controls. A model may choose from the list but can't invent a target. |
| **V6** | Submitting | Filling a field never submits it. Submitting is a separate command. |
| **V7** | Unmatched speech | Never sent to an agent automatically. It opens the palette, or needs "ask the agent…". |
| **V8** | Risk | Easy to reverse: do it, then show it. Destructive: confirm first (§ 7). |
| **V9** | Shared actions | Voice and agents use the same typed UI actions, so there's one path to test and gate. |
| **V10** | Tool approvals | Hands-free can approve agent tools, one run at a time, by a phrase naming the tool. "Always allow" stays manual. |
| **V11** | Offline | Every part of voice works offline. No step may need a remote model. |
| **V12** | Ask the agent | Shows a short window to cancel before the message sends. |

## 4. How it fits together

```
mic → wake word* → end of speech → Whisper → router
                                              ├─ dictate → target field
                                              ├─ command → UI action
                                              └─ ask     → chosen chat → agent → UI action (MCP)
* hands-free only
```

**Process split.** Capture, the control list and the voice bar live in the renderer. Whisper, Piper and the wake word detector live in main, behind the existing `SpeechService`.

### 4.1 Transcription

Try these in order and stop when commands feel quick enough:

1. **Shorten Whisper's audio window** (`--audio-ctx`) for short clips. Whisper otherwise processes 30 seconds of audio however short the clip is.
2. **Keep a warm `whisper-server`**, bound to `127.0.0.1` on a random port, started on first use and stopped when idle. The pinned v1.8.6 Windows release includes it. `fetch-whisper.cjs` would need to copy it on Windows and build it on macOS and Linux.

Early measurements support this order, but they are **rough**: synthetic voices, `base` model, one Windows laptop, and large swings between runs. On a warm server, 2–3 second commands took about 150–230 ms with a short window and about 900–1,800 ms with the full one, with nearly identical text. Loading the model accounts for only about 200 ms.

**To check before building:** a controlled timing run, and whether a short window cuts off longer dictation. Choose the window from the clip length, and use the full window when unsure.

**Vocabulary hints.** Pass `--prompt` with a short list: "Kleron", panel names and the project name. In the same test, "Kleron" was misheard every time without a hint and correct every time with one. Hints can distort similar words, so keep the list short, and never use one to detect the wake word.

### 4.2 Router

First match wins:

1. Dictation or command, set by which shortcut was pressed. In hands-free, "type…" or "dictate" starts dictation.
2. Built-in phrases: "cancel", "undo", "dismiss", "show numbers", "stop listening".
3. The user's own phrases ("when I say X, do Y").
4. Fuzzy match on command labels, `aliases` and panel `keywords`.
5. For an unclear match, show up to three numbered choices. A local model may narrow the list first, through a new Ollama `DecisionService` transport, but it's optional. Today's transports are all remote, so voice never uses them (V11).
6. No match: open the command palette with the transcript filled in.

Only commands on an explicit **voice allowlist** can run. `chat:permission-allow`, `chat:permission-allow-always` and `explorer:delete` stay off it.

## 5. UI actions

A small typed set, each returning `{ ok, message, undo? }`:

`openPanel` · `focusPanel` · `closePanel` · `newChat({ prompt? })` · `switchSpace` · `runCommand(id)` · `listControls` · `focusControl(id)` · `pressControl(id)` · `fillField(id, text)`

- Panel opens go through the layout store's `resolvePosition`, like every other programmatic open.
- Agents get these through **one** MCP tool, `kleron_ui_action`, with a real reply instead of a broadcast. It uses the existing approval gate. `listControls` and `focusPanel` can be allowed without asking.
- Undo is offered only when an action returns one.

## 6. Choosing the right field

`listControls` returns what's on screen: a short id, role, accessible name, panel, and whether it's focused. It uses the same names a screen reader does.

**It must leave out** hidden or `inert` content (warm spaces stay mounted), anything behind an open dialog, and password or API key fields. Field contents are never included by default.

**Resolution order.** Stop at the first rule that gives one answer:

1. The field was named.
2. A field has focus.
3. An open dialog's field, or the last field used.
4. The request implies it ("search for…").
5. Ask, with a number on each candidate.

**Before filling**, outline the field and name it in the bar. Insert text as real input at the cursor, so undo and form state keep working. For terminals, paste without pressing Enter.

**Show numbers** labels every control and works at any time, so a badly labelled control is still reachable. Dense screens need a scope: "show numbers in Git".

**Browser panel.** Reuse `previewInput.ts` and add lookup by name. It stays behind `agents.preview.allowInput`.

**Labels.** The November audit found about 63 fields labelled only by placeholder. Some may be fixed since. Finish that work first; it also helps screen readers and the operating system's voice control.

## 7. The voice bar

States: listening, working, target, done, which field, which command, confirm, failed, nothing heard, no microphone, downloading model.

- **Position:** centred under `TopMenu`, which shows in both the Hub and spaces. At the bottom it covers the composer.
- **Never cover the target.** If the bar overlaps a control it's asking about, it moves below it.
- **Native views** (Browser, Artifacts) paint over the DOM. Add the bar's rectangle to the overlap check in `useNativeViewOverlay`, as toasts do.
- **Focus:** status messages never take focus. Questions take it and hand it back.
- **Mic indicator:** visible in `TopMenu` whenever the mic is live. Clicking it stops listening.
- **Accessibility:** a polite live region, reduced motion, and no meaning carried by colour alone.

| Situation | Push-to-talk | Hands-free |
|---|---|---|
| Result | Hides after a few seconds | Stays until dismissed or the next command |
| Unclear | Number key or click | Read aloud, then say a number |
| Destructive | Click or keypress, focus starts on Cancel | Say the full phrase, such as "confirm clear history". "Yes" does nothing. |
| Tool approval | Unchanged, in the chat | Read aloud, then say a phrase naming the tool, such as "allow npm test". One run only. |
| Ask the agent | Short window to cancel, then sends | Same, and "cancel" stops it |
| Palette | As today | Results are numbered |

## 8. Hands-free setup

Shown the first time hands-free is turned on, not in the main onboarding.

1. **Choose a word.** The empty field comes first, with "Or use **Talisman**" below it. No list of suggestions.
2. **Check it.** Warn, without blocking, about words that are short, common while coding, or close to Alexa, Google or Siri. Say why.
3. **Try it.** Say it three times and see each one register. If it misses, offer more sensitivity or another word.
4. **Use it.** Finish with a real command.

The whole flow must work by voice, including entering and correcting the word. Hints and the header always show the user's own word. It's a personal setting, never stored in the project.

**Detection** uses a dedicated wake word detector, not Whisper. The candidate is [sherpa-onnx keyword spotting](https://k2-fsa.github.io/sherpa/onnx/kws/index.html), which takes custom keywords without retraining and has a sensitivity for each. It adds a native dependency, so check packaging on all three platforms first.

After a command, keep listening for a few seconds so follow-ups don't need the word. Audio before the wake word is never stored or transcribed.

## 9. Privacy and safety

- Speech recognition stays on this machine.
- Transcripts aren't logged. Diagnostics record timings, states and error types only.
- Keep the last thing heard in Voice settings for debugging, in memory only.
- A false wake-up must be harmless, which V7 and the allowlist cover.
- Anyone in earshot can speak to an open mic. Say so in setup.

## 10. Settings and shortcuts

New keys sit beside the existing `chat.speech.*` keys, in the current Voice tab. Names are provisional:

| Key | Default | Tier |
|---|---|---|
| `voice.control.enabled` | `false` | min `lite`, like `chat.speech.enabled` |
| `voice.handsFree.enabled` | `false` | min `lite`; accessibility shouldn't need a higher mode |
| `voice.wakeWord` | `Talisman` | ungated sub-setting |
| `voice.wakeSensitivity` | to be set by testing | ungated sub-setting |
| `voice.barDuration` | a few seconds, or until dismissed | ungated sub-setting |
| `voice.spokenReplies` | off; on in hands-free | ungated sub-setting |
| `voice.phrases` | empty | ungated sub-setting |

Add a push-to-talk command shortcut and palette entries for each mode. Dictation keeps `chat.speech.dictate`.

## 11. Build order

| Phase | Delivers | Depends on |
|---|---|---|
| **1. Better dictation** | Short window, vocabulary hints, end-of-speech detection, insert at the cursor of the focused field, no silent drops | None |
| **2. Control list and UI actions** | `listControls`, the typed actions, `kleron_ui_action`, remaining field labels | None; can run beside 1 |
| **3. Voice commands** | Router, allowlist, voice bar, field targeting, show numbers, settings and shortcuts | 1 and 2 |
| **4. Hands-free** | Wake word, setup, spoken prompts, confirmation phrases, custom phrases | 3 |
| **5. Agents and Browser** | "Ask the agent…", lookup by name in the Browser panel | 2 and 3 |

Phases 1 and 2 are useful even if the rest never ships.

## 12. Done when

- A push-to-talk command gives a result within about a second of you stopping, on a mid-range laptop.
- With no mouse or keyboard, someone can open a panel, fill in and submit a commit message, start a chat, undo a mistake and turn the mic off.
- A command never fills a hidden field, a password field, or a field behind a dialog.
- Nothing destructive runs from one misheard phrase.
- `npm run audit:a11y` passes with the voice bar open.
- People who rely on voice control, including some with atypical speech, have tried it. Until then, don't describe it publicly as an accessibility feature.

## 13. Open questions

| # | Question | Next step |
|---|---|---|
| **Q1** | Does Talisman work as a wake word? | Whisper transcribed it correctly in a small synthetic test, but no detector has been tried. Test real voices, plus an hour of ordinary talk and typing. |
| **Q2** | How long is the cancel window before "ask the agent" sends? | Start at about 3 seconds and adjust in use. Hands-free may need longer. |
