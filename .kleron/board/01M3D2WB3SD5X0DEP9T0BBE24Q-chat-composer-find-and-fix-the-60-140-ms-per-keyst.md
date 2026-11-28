---
taskId: 01M3D2WB3SD5X0DEP9T0BBE24Q
title: >-
  chat composer: find and fix the ~60–140 ms per-keystroke cost with nothing
  streaming
status: done
priority: high
labels:
  - renderer
  - performance
  - chat
  - typing-lag
workstream: WS25
workstreamId: WS25-18
order: 46
created: '2026-09-25T20:07:34.250Z'
updated: '2026-11-27T15:50:48.724Z'
---
**Typing in the chat composer costs a long task on almost every keystroke even when nothing is streaming, so fast typing and held keys fall behind.**

## Update (2026-09-25 evening): the hypotheses below don't fit the `perf:vue` data

`perf:vue` has now captured idle typing (20:06–20:46, `typing: true`, `streaming: 0`):

- **Vue rendering is cheap.** `<Chat> patch` is 2–3 ms per keystroke, including `<ChatPrompt>`. Hypothesis 1 is true (Chat.vue re-renders on every keystroke), but it's a 3 ms cost, not 60–140 ms. Hypothesis 2 would show `<ChatMessages>` / `<ChatMessageList>` patches on keystrokes; it doesn't.
- **Recent idle typing had no lag.** From 20:25 to 20:46 there were no `perf:input` or `perf:longtask` bursts while typing.
- **The lagging burst wasn't Vue or script.** At 19:56:22–31: 177 slow keystrokes, up to 568 ms, but no `perf:longtask` and only 235 ms of Vue rendering across the whole burst. Time spent outside both observers means rendering: style, layout or paint. The page had about 175,000 characters of text (`dock:health`, `bodyTextChars`), and a context card with an image was being added (`<ContextCardStrip>`).
- Event Timing durations include queueing, so a few long frames make every keystroke behind them read as slow.

**Attribution added:** `ebe1b75a` logs `perf:frame` (Long Animation Frames). Each burst splits time into `scriptMs`, `forcedLayoutMs`, `renderMs` and `styleLayoutMs`, and ranks the scripts that ran (`byScript`). It runs in production builds whenever diagnostics are on. Reports also carry `domElements`, and the chat probe now reports `messages` and `draftChars`.

**Next step:** reproduce the lag once, in the production build (`npm run build && npm run start`) or in dev, then read the `perf:frame` entries from the same seconds as the `perf:input` burst:
- High `forcedLayoutMs` with a composer script on top: a synchronous `scrollHeight` read (autoresize) on a large page. Fix it at the composer.
- High `styleLayoutMs` with little script: page-wide style or layout per keystroke. Look for class or attribute changes high in the tree on each keystroke, and consider `contain: content` on the transcript.
- High `scriptMs`: the named script is the fix target.

Separate finding (own card): the first mount of the transcript after a page load blocks for about 800 ms, about 30 ms per message (20:06:19, 20:27:07, 20:29:08).

## Measured (dev, 2026-09-25, `streaming: 0`, focus `TEXTAREA`)

- 18:51: `perf:longtask` **227 long tasks in ~40 s, each 50–104 ms**, while typing.
- `perf:input` bursts: 63–269 slow keystrokes per burst, max 176–344 ms.
- The composer autoresize fix (`29547608`, off above 4,000 characters) did not remove it. These drafts were ordinary length.
- It is not the main process: no `main:stall` during these bursts.

The **cause is not yet attributed**. The `perf:vue` observer (see note) now logs per-component render time, but no `perf:vue` entry has been captured *while typing* yet. Capture one first.

## Leading hypotheses (unverified, check against `perf:vue` data)

1. **Chat.vue re-renders its whole template per keystroke.** `input` (the draft) is read directly in `Chat.vue`'s own template: `v-model="input"` (~line 403), `:input="input"` (~501), plus `composerAutoresize`, `canSubmit`, the placeholder computed and the typeahead menus (`slashMenu` / `fileMenu`, ~277/334). Any of those makes Chat.vue's render function a dependency of the draft.
2. **That re-render reaches the transcript.** The `UChatMessages` default slot is conditional (`<template v-if="convMessages.length === 0" #default>` / `<template v-else #default>`, ~lines 91-186). Conditional slots compile as dynamic slots, which forces `UChatMessages` to re-render whenever Chat.vue does. Whether `ChatMessageList` then patches depends on its props staying identical (`:messages="convMessages"` should be a stable computed ref).
3. **Per-keystroke work in the typeahead.** `useChatTypeaheads.ts` runs regex `extractQuery` over the whole draft on each change. It's linear and should be cheap, but confirm.

## Work

1. Add draft size to the diagnostics context. In `stores/chat.ts`, extend the `registerProbe('chat', …)` probe (~line 810) with `draftChars` and `messages` for the focused conversation. That's cheap: it's sampled only at report flush.
2. With diagnostics on in dev, type for 30 s in a large conversation with nothing streaming, then read the `perf:vue` `byComponent` ranking.
3. Fix the top offender. Likely options, in order of preference:
   - Make the transcript slot unconditional (one `#default` with the `v-if` inside it), so `UChatMessages` isn't force-updated.
   - Move the composer (textarea + typeahead menus + submit state) into its own child component that owns the `input` reads, so Chat.vue's render no longer depends on the draft.
4. Re-measure. Keystroke `perf:input` bursts with nothing streaming should disappear.

## Test

- Live, dev, diagnostics on: in the same large conversation, hold a key for 5 s. There should be no `perf:input` entries above 100 ms and no `perf:longtask` bursts.
- Unit where practical. For example, a component test asserting that `ChatMessageList` does not re-render when only the draft changes (render-count spy), if the test setup allows mounting it.

## Note

- The `perf:vue` observer is uncommitted in the main checkout (`diagnostics/install.ts`, `diagnostics/report.ts`). It sets `app.config.performance = true` in dev when diagnostics are on, which adds some overhead to every render. Turn diagnostics off to compare felt latency.
- Related: the Agents panel re-rendering on every streamed event is its own card and explains the lag *during* streaming. This card is the nothing-streaming case.

## Resolution (2026-11-27)

Fixed by `27621519` (perf(chat): size-contain the message thread): the long-chat lag was the flex-1 thread scroller re-measuring the whole thread on every keystroke, and `[contain:size_layout]` on it in `Chat.vue` removes that. PR #117 also skips composer autoresize for drafts over 4,000 characters. The card's other options (a composer split, a render-count test) were not needed. Closed in the 2026-11-27 ticket hygiene pass.
