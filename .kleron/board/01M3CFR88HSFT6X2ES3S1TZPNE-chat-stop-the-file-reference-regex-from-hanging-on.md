---
taskId: 01M3CFR88HSFT6X2ES3S1TZPNE
title: 'chat: stop the file-reference regex from hanging on long slash paths'
status: in-review
priority: high
labels:
  - chat-ui
  - performance
  - renderer
  - upstream
workstream: WS25
workstreamId: WS25-7
effort: low
order: 16
created: '2026-09-25T14:33:17.318Z'
updated: '2026-09-25T20:51:23.518Z'
---
**`FILE_REF_RE` backtracks exponentially, so one chat token can block the renderer for seconds.**

In `src/renderer/src/utils/markdownFileRef.ts:19-20`, the path-segment class `[^\s<>"'`|*?:\\]` excludes `\` but not `/`. The pattern `(?:X+[\\/])+X+\.ext` can therefore split a slash-separated token in exponentially many ways before it fails.

It triggers on any slash-separated token with no known file extension, such as a long route, a package path or a URL fragment that linkify didn't consume. `useMessageSegments.ts:195-211` re-renders the whole streaming text part on every chunk, so the cost repeats for as long as the token is in the streaming message.

## Measured

| input | cost |
|---|---|
| Raw regex, `ab/ab/…` with 20 / 22 / 24 segments | 6 / 32 / 89 ms |
| Through markdown-it with the plugin, 24 segments | 258 ms |
| Through markdown-it with the plugin, 28 segments | **4.2 s** |

Numbers from `docs/plans/bench/renderer-c.spec.ts`, `renderer-c2.spec.ts` and a standalone run. URLs are unaffected (linkify consumes them first), and so are paths that end in `/`.

## Work

- Add `/` to the excluded characters of both segment classes, so each segment is `[^\s<>"'`|*?:\\/]+`. Separators then match only `[\\/]`, which removes the ambiguity.
- Keep every existing positive and negative case in `markdownFileRef.spec.ts` passing.

## Test

- A 40-segment slash token with no extension renders in under 5 ms.
- Normal refs (`src/main/foo.ts`, `src/a/b.vue:12`, `./x/y.md`, `C:\a\b.ts`) still become file-ref pills.

## Ownership

This is Michael's regex (2c27652a). It's a small fix, but get his sign-off.

## Verification

`npx vitest run src/renderer/src/utils`, then `npm run lint && npm run typecheck`.

Report: finding U-regex.
