---
name: build-aub-thin-widget
description: Interactive wizard that guides the user through building an AllUrBase thin widget — asks multiple-choice and open-ended questions then generates a valid manifest.json and index.js, writing them to ~/.allurbase/widgets/<id>/
argument-hint: [optional widget name to pre-fill]
allowed-tools:
  - AskUserQuestion
  - Write
  - Bash
  - Read
  - TodoWrite
---

# /build-aub-thin-widget

<objective>
Guide the user through building an AllUrBase **thin widget** step by step, using targeted questions to gather all required configuration. A thin widget lives entirely in the taskbar trigger area — it shows a button with an optional label, badge, and tooltip. It has no flyout panel. At the end, write the fully valid `manifest.json` and `index.js` to `~/.allurbase/widgets/<id>/` (creating the directory if needed) and confirm success.

A thin widget's iframe is invisible — it runs in the background and uses `bridge.setData()` to push updates to the trigger UI.
</objective>

<process>

## Phase 1 — Identity

Use `AskUserQuestion` for each question. Pause between questions to incorporate the user's answer before asking the next.

**Q1 — Name**
Ask: "What's the name of your widget? This appears in the Settings panel."
→ Store as `name`. If the user passed an argument to the slash command, pre-fill it and confirm instead of asking from scratch.

**Q2 — ID**
Ask: "What's the widget ID? Use reverse-domain format for uniqueness (e.g. `com.yourname.my-widget`). Suggestion based on your name: `com.local.<slugified-name>`"
→ Store as `id`. Validate that it contains only lowercase letters, numbers, dots, and hyphens.

**Q3 — Author**
Ask: "Who's the author? (Your name or organization)"
→ Store as `author`.

**Q4 — URL** (multiple choice)
Ask: "Do you want to include a homepage or documentation URL?"
Options:
- Yes — I'll provide a URL
- No — skip this

→ If yes, ask for the URL as a follow-up open-ended question. Store as `url`.

---

## Phase 2 — Purpose (used to scaffold JS)

**Q5 — What does it do?**
Ask: "Describe what this widget should do in plain English. What data will it fetch or track? What does the user see?"
→ Store as `description` (free text, used to guide the generated JavaScript comments and logic scaffolding).

---

## Phase 3 — Trigger Appearance

**Q6 — Icon**
Ask: "Which Lucide icon should the trigger button use? Enter the icon name without the `i-lucide-` prefix (e.g. `clock`, `bell`, `wifi`, `cpu`, `git-branch`, `activity`)."
→ Store as `icon`. Prefix it: `"i-lucide-<answer>"`.

**Q7 — Label** (multiple choice)
Ask: "Should the trigger button show a text label?"
Options:
- No label
- Static label (always the same text)
- Dynamic label (bound to a data value your widget sets)

→ If static: ask "What text?" → `trigger.label = "<text>"`
→ If dynamic: ask "What data key holds the label text?" → `trigger.label = { bind: "<key>" }`

**Q8 — Badge** (multiple choice)
Ask: "Should the trigger show a numeric badge (a small counter overlay)?"
Options:
- No badge
- Yes — show a number

→ If yes:
  - Ask "What data key holds the count?" → store as `badgeKey`
  - Ask "Hide the badge when the count is zero?" (Yes / No) → `hideWhenZero`
  - Ask "Do you want badge color rules? (e.g. turn red when count > 5)" (Yes / No)
    - If yes: ask "Describe your color rules, one per line. Format: `<count> <operator> <number> → <color>` (e.g. `count > 0 → red`, `count > 10 → orange`). Valid colors: green, yellow, orange, red, blue, purple, pink, gray."
    - Parse the user's free-text rules into the structured `rules` array.
  - Build `trigger.badge` object.

**Q9 — Tooltip** (multiple choice)
Ask: "Should the trigger show a tooltip when hovered?"
Options:
- No tooltip
- Static tooltip (always the same text)
- Dynamic tooltip (bound to a data value)

→ Static: ask "What text?" → `trigger.tooltip = { static: "<text>" }`
→ Dynamic: ask "What data key?" → `trigger.tooltip = { bind: "<key>" }`

**Q10 — Pulse** (multiple choice)
Ask: "Should the trigger pulse/animate to draw attention based on a condition?"
Options:
- No
- Yes — pulse when a data value is truthy

→ If yes: ask "What data key controls the pulse?" → `trigger.pulse = { bind: "<key>" }`

---

## Phase 4 — Click Action

**Q11 — Action** (multiple choice)
Ask: "What should happen when the user clicks the trigger button?"
Options:
- Nothing (the widget is display-only)
- Send a command to my widget's JavaScript (bridge-command)
- Open a URL in the system browser (shell-open)

→ Nothing: no `action` field.
→ bridge-command: ask "What command name should be sent?" → `action = { type: "bridge-command", command: "<name>" }`
→ shell-open: ask "What URL should open?" → `action = { type: "shell-open", url: "<url>" }`. Also add `permissions["shell.openExternal"] = true`.

---

## Phase 5 — Data & Refresh

**Q12 — Network** (multiple choice)
Ask: "Does your widget need to fetch data from the internet?"
Options:
- No — it's local/self-contained
- Yes — I'll list the hostnames it talks to

→ If yes: ask "List the hostnames your widget will fetch from, one per line (e.g. `api.github.com`, `wttr.in`). Do not include `https://` — just the hostname."
→ Parse into `permissions.network` array.

**Q13 — Auto-refresh** (multiple choice)
Ask: "Should the widget automatically refresh its data on a timer?"
Options:
- No — only manual or event-driven refresh
- Yes — on an interval
- Yes — when the app window regains focus
- Yes — both interval and on focus

→ If interval: ask "How often should it refresh? Enter seconds (e.g. `30` for every 30 seconds)." Multiply by 1000 for `refresh.interval`.
→ On focus: `refresh.onFocus = true`.

---

## Phase 6 — Context Menu

**Q14 — Context Menu** (multiple choice)
Ask: "Do you want a right-click context menu on the trigger button?"
Options:
- No
- Yes

→ If yes:
  Ask: "How many menu items do you want? (Enter a number, max 8)"
  Then for each item, ask:
    - "Is item #N a separator, or a clickable action?" (separator / action)
    - If action: "Label for item #N?" and "Command name sent to your widget when clicked?"
  Build the `menu` array. Add a final separator + "Refresh" item automatically if they didn't include one.

---

## Output Generation

Once all questions are answered:

### 1. Build the manifest object

Assemble all collected values into a valid `WidgetManifest` object. Omit optional fields that the user skipped. The `type` is always `"thin"`. Do not include `flyout`.

### 2. Scaffold the JavaScript

Generate an `index.js` that:
1. Sets initial state with `bridge.setData()` using all the data keys referenced in the manifest (label bind keys, badge bind key, tooltip bind key, pulse bind key) — use sensible placeholder values.
2. If the widget fetches data: includes a `fetchData()` async function with a `fetch()` call to the first allowed hostname (placeholder URL) and a `.catch()` that sets an error state.
3. Calls `fetchData()` immediately if network was requested.
4. Registers `bridge.onRefresh(() => { fetchData() })` if refresh was configured.
5. If a bridge-command action was set: registers `bridge.onCommand("<command>", () => { ... })` with a TODO comment.
6. If context menu items were added: registers a `bridge.onCommand()` for each menu item's command.
7. Includes short inline comments only where the WHY is non-obvious (e.g. why a specific data key name was chosen).

The JS must be self-contained (no imports/requires), plain IIFE-compatible JavaScript. Do not use ES module syntax.

### 3. Write the files

Run the following sequence:
1. `Bash`: Create the widget directory: `mkdir -p ~/.allurbase/widgets/<id>`
2. `Write`: Write `~/.allurbase/widgets/<id>/manifest.json` — pretty-printed JSON, 2-space indent.
3. `Write`: Write `~/.allurbase/widgets/<id>/index.js` — the generated JavaScript.

### 4. Confirm

Tell the user:
- Where the files were written
- What data keys they need to populate with `bridge.setData()` (list them)
- What `bridge.onRefresh` / `bridge.onCommand` handlers are already wired
- What they should customize next (the `fetchData` URL, initial values, etc.)
- That they can reload widgets in aUB from **Settings → Widgets → Reload**

</process>

<notes>
- Always ask questions one at a time. Do not dump all questions at once.
- If the user's answer is ambiguous, ask a clarifying follow-up before moving on.
- After collecting all answers, show a brief summary ("Here's what I'll generate: …") and ask for confirmation before writing files.
- The manifest `type` is always `"thin"` for this wizard. If the user describes something with a flyout panel, redirect them to `/build-aub-rich-widget`.
- `bridge` is injected automatically — the widget code never needs to import or declare it.
- Lucide icon names: remind the user they can browse at lucide.dev if unsure.
- The `~/.allurbase/widgets/` path resolves to `%USERPROFILE%\.allurbase\widgets\` on Windows. Use `~` in paths — Bash will expand it.

## Installation

To install this skill globally so `/build-aub-thin-widget` is available in any Claude Code session:

```bash
cp docs/widgets/skills/build-aub-thin-widget.md ~/.claude/commands/build-aub-thin-widget.md
```
</notes>
