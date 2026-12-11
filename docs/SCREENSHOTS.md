# Screenshot Guide for README

This document outlines the screenshots needed for the README to make Kleron more presentable for public launch.

## Recommended Screenshots

### 1. Hero Screenshot (Priority: High)

**What to capture:** The main Kleron workspace showing either:
- **Option A (Editor Mode):** Editor in center with Terminal and Explorer docked on sides
- **Option B (Chat Mode):** Active chat with an agent showing diff cards

**Where in README:** Right after the opening description, before "What you get"

**Requirements:**
- High resolution (at least 1920x1080)
- Clear, readable code/text
- Light or dark theme (or both as alternatives)
- Shows Kleron's distinctive UI (dockable panels, modern interface)

**How to capture:**
```bash
npm run dev
# Open a sample project
# Arrange panels in an attractive layout
# Take screenshot with native OS tool or browser DevTools
```

### 2. Feature Highlights (Priority: Medium)

Small screenshots or GIFs showing key features:

#### A. Diff Cards
- Shows an edit appearing in chat as a live diff
- Demonstrates "see every step" promise

#### B. Kanban Board
- The `.kleron/` board in action
- Shows cards in different columns (To Do, In Progress, etc.)

#### C. Hub and Spaces
- Multiple spaces open with the Hub's "Needs you" inbox
- Demonstrates multi-project workflow

#### D. Preview Panel
- Embedded app preview with element selection
- Shows the inspector capabilities

### 3. Quick Start Animation (Priority: Low, Optional)

**What to show:** A short GIF (max 10 seconds) of:
1. `npm install` running
2. `npm run dev` starting
3. Kleron opening

**Where in README:** In the Quick start section

**Format:** GIF or WebM, optimized for file size

## Screenshot Locations

Recommended directory structure:
```
docs/
  screenshots/
    hero-editor-mode.png
    hero-chat-mode.png
    feature-diff-cards.png
    feature-kanban.png
    feature-hub-spaces.png
    feature-preview.png
    quick-start.gif  (optional)
```

## Embedding in README

Once screenshots are generated, add them to README.md:

```markdown
# Kleron

**A workshop, not a factory.**

![Kleron workspace](docs/screenshots/hero-editor-mode.png)

Kleron is a development engine for people who write code...
```

For feature highlights, consider a grid layout:

```markdown
## Key Features

<table>
<tr>
<td width="50%">

### See Every Step
![Diff cards](docs/screenshots/feature-diff-cards.png)

</td>
<td width="50%">

### Work Across Projects
![Hub and Spaces](docs/screenshots/feature-hub-spaces.png)

</td>
</tr>
</table>
```

## Notes for Screenshot Generation

1. **Use a clean project:** Create a demo project with clear, understandable code
2. **Redact sensitive info:** No personal API keys, tokens, or real project names
3. **Keep it authentic:** Show real functionality, not mocked data
4. **Optimize file sizes:** Use PNG for screenshots, optimize with tools like `pngquant`
5. **Consider accessibility:** Ensure text is readable and contrast is good
6. **Theme consistency:** Choose light or dark theme and stick with it across all screenshots

## Alternative: Video Walkthrough

If screenshots prove difficult, consider a short video walkthrough (60-90 seconds) that demonstrates:
- Opening Kleron
- Creating a chat with an agent
- Reviewing a diff card
- Applying changes

Upload to YouTube or convert to an optimized GIF for the README.

## Current Status

As of 2024-12-11, no screenshots exist in the repository. The app requires `npm install` and `npm run dev` to generate them, which requires Node.js 24+ and build dependencies.

For quick testing without full build:
```bash
npm run build:unpack  # Creates unpacked app in dist/<version>/
```
