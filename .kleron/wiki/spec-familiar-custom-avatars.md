---
title: 'Spec: Custom Familiar Avatars (User & Agent Prototypes)'
created: '2026-12-09T22:50:02.900Z'
updated: '2026-12-09T22:50:02.900Z'
---
# Spec: Custom Familiar Avatars (User & Agent Prototypes)

> **Status:** draft spec (2026-12-09). Companion to [[spec-familiar-avatar]] and [[spec-familiar-squad]].

## 1. Premise

Kleron ships 14 built-in Familiar animals built on a strict separation between **species art + anchors** (`ears`, `head`, `detail`, `accent`, coordinates) and the **shared expression, palette, motion, and 2.5D gaze engine**.

Because every species speaks the same `100×100` SVG contract and semantic CSS classes, users and agents can author new animals without writing CSS, animations, or expression art: a single validated JSON spec dropped into `~/.kleron/avatars/<id>.json` automatically inherits all 7 expressions, 13 fur palettes, 3 tones, 7 accent colors, dark-fur handling, badge circle cropping, 2.5D cursor gaze, whisker/ear/gill motion, and Discord PNG rasterization.

---

## 2. Decisions

| # | Topic | Decision |
|---|---|---|
| C1 | Scope of customization | **Kit-compatible species definitions first** (`ears`, `head`, `detail`, optional `accent.svg`, anchors, defaults). Custom expressions and custom hex ramps stay out of scope for v1 so every custom animal remains cohesive with the app and recolorable in the picker. |
| C2 | Storage location | `~/.kleron/avatars/<id>.json` (user-level, outside every repo, sibling to `~/.kleron/familiars/`). Keeps custom avatars clear of `squadProtectedPaths` (`src/main/familiar/squad/squadGate.ts`) while keeping writes gated through Kleron. |
| C3 | Open species IDs | Split `BuiltInFamiliarSpeciesId` (the 14 shipped) and widen `FamiliarSpeciesId` to `BuiltInFamiliarSpeciesId \| (string & {})`, validated against `FAMILIAR_ID_PATTERN` (`/^[a-z0-9][a-z0-9-]{0,63}$/`). Custom IDs cannot shadow built-in species IDs. |
| C4 | Graceful fallback | If a Familiar file (`~/.kleron/familiars/<id>.md`) references a custom species whose file was later deleted or fails validation, `renderAvatar()` falls back to `cat` without throwing and the picker surfaces a subtle missing-species notice. |
| C5 | SVG security boundary | Custom SVG fragments render inline in the main renderer (`v-html` / SVG DOM). Every custom fragment (`ears`, `head`, `detail`, `accent.svg`) **must** pass a strict geometry-only DOMPurify allowlist sanitizer + size/node cap before storage **and** before render. |
| C6 | Agent authoring loop | Agents create custom avatars through dedicated MCP tools (`kleron_avatar_list`, `kleron_avatar_preview`, `kleron_avatar_save`) rather than editing `~/.kleron/avatars/` directly. `kleron_avatar_save` requires explicit user approval. |
| C7 | Visual verification | `kleron_avatar_preview` generates an HTML contact sheet (all 7 expressions, 96/48/32/24/16px badge crops, light & dark UI, and midnight-fur check) published as an artifact so agents can inspect their drawing with `kleron_screenshot_artifact` before saving. |
| C8 | Registry pattern | Mirror `SquadRoster` (`src/main/familiar/squad/SquadRoster.ts`): `chokidar`-watched folder in `src/main/`, Zod validation, non-throwing broken-file reporting, broadcast over IPC to a renderer Pinia store. |

---

## 3. Custom Avatar File Schema (`~/.kleron/avatars/<id>.json`)

```ts
export interface CustomAvatarFile {
  /** Schema version; currently 1. */
  version: 1
  /** Matches filename stem; /^[a-z0-9][a-z0-9-]{0,63}$/. Cannot collide with built-in species. */
  id: string
  /** Display name shown in the picker (1–32 chars). */
  label: string
  /** Which part takes the look's accent color (`eye`). */
  accent: {
    part: 'eyes' | 'ears' | 'nose' | 'face' | 'spots' | 'gills'
    label: string
    stop?: 100 | 300 | 400 | 500 | 700 | 800 | 900
    /** Optional SVG fragment rendered only when accent !== 'ink'. */
    svg?: string
  }
  /** Default look applied when the species is selected in the picker. */
  colors: {
    color: FamiliarFurColor
    eye: FamiliarEyeColor
    tone?: FamiliarTone
  }
  /**
   * Depth-layered SVG fragments inside the 100×100 design box (viewBox "-4 -4 108 108").
   * - `ears`: behind skull pivot (counter-shifts during 2.5D gaze). Wrap pairs in `.ear-l`/`.ear-r` or `.gills-l`/`.gills-r`.
   * - `head`: skull pivot plane.
   * - `detail`: snout, muzzle, nose, beak, whiskers (shifts forward during 2.5D gaze). Wrap whiskers in `.whisk-l`/`.whisk-r`.
   */
  ears: string
  head: string
  detail: string
  /** Face anchors in 100×100 space. */
  eyeY: number
  eyeDX: number
  eyeScale: number
  mouthY: number | null
  mouthScale?: number
  blushDX: number
  blushY: number
  browLift?: number
  miniEye?: number
  /** Sleep `zzz` anchor `[x, y]`. */
  z: [number, number]
  /** Circle badge crop `[centerY, radius]` used at <= 32px. */
  crop: [number, number]
  /** Keep dark ink on `midnight` fur when the face sits on a pale mask. */
  faceOnLight?: boolean
}
```

### 3.1 Allowed Semantic Classes

Custom SVG geometry paints through Kleron's semantic classes so recoloring, dark-fur rules, outlines, and animations work automatically:

- **Fills & strokes**: `.fur`, `.shade`, `.light`, `.sil` (receives rim/outline stroke), `.nose`, `.beak`, `.beak-shade`, `.beak-hl`, `.ink-fill`, `.ink-stroke`, `.thin`, `.whisk`, `.grain`, `.hl-sm`, `.soft-shade`, `.soft-sheen`.
- **Accents**: `.acc` (in `accent.svg`), `.acc-target` (in `ears` or `detail` for `ears`/`face`/`nose`/`gills` accent parts).
- **Motion hooks**: `.ear-l`, `.ear-r` (idle twitch, alert perk, sleep/fail droop), `.gills-l`, `.gills-r` (ambient sway), `.whisk-l`, `.whisk-r` (cheek-root downward bend & bounce).

---

## 4. Security & SVG Sanitization

Built on the existing DOMPurify SVG sanitizer pattern in `src/renderer/src/utils/artifactSvg.ts`, with a tighter geometry-only profile (`sanitizeAvatarSvg`):

- **Allowed elements**: `path`, `circle`, `ellipse`, `rect`, `polygon`, `polyline`, `line`, `g`.
- **Forbidden elements**: `script`, `foreignObject`, `style`, `image`, `use`, `iframe`, `object`, `embed`, `a`, `text`, `tspan`, `animate`, `animateTransform`, `set`, `filter`, `fe*`, `linearGradient`, `radialGradient`, `pattern`, `mask`, `clipPath`, `defs`.
- **Allowed attributes**: `d`, `cx`, `cy`, `r`, `rx`, `ry`, `x`, `y`, `width`, `height`, `points`, `x1`, `y1`, `x2`, `y2`, `transform`, `class`, `opacity`, `fill-opacity`, `stroke-opacity`, `stroke-linecap`, `stroke-linejoin`, `stroke-width` (only numeric), `fill` (only `none` — colors must come from semantic classes, preventing raw hex/URI injection), `stroke` (only `none` or `var(--light)` / `var(--shade)`).
- **Class filtering**: Strip any class token not in the §3.1 allowlist so custom markup cannot trigger unexpected CSS rules.
- **Resource bounds**: Max 16 KB total per JSON file, max 60 SVG elements across `ears + head + detail + accent.svg`, numeric anchors bounded to `[-20, 120]` (`eyeScale` `0.4..2.0`, `crop[1]` `18..56`).
- **Defense in depth**: Sanitize on main-process load/save **and** sanitize/validate in renderer `useAvatarRegistryStore` before handing to `renderAvatar()`.

---

## 5. Architecture & Data Flow

### 5.1 Main Process (`src/main/familiar/avatars/`)
- **`CustomAvatarRegistry`**:
  - Watches `~/.kleron/avatars/` (`depth: 0`, `*.json`, 150ms debounce) via `chokidar`.
  - Validates each file with Zod + `sanitizeAvatarSvg`, producing `{ avatars: CustomAvatarFile[], broken: { id: string; error: string }[] }`.
  - Rejects IDs colliding with `BUILT_IN_FAMILIAR_SPECIES_IDS`.
  - Exposes `list()`, `get(id)`, `save(spec)` (atomic write), `delete(id)`, and `onChanged(cb)`.
- **Familiar file integration** (`src/main/familiar/squad/familiarFile.ts`, `draftFamiliar.ts`):
  - `parseFamiliarFile` accepts any `avatar.species` matching `FAMILIAR_ID_PATTERN` (built-in or custom) rather than rejecting unknown IDs at YAML parse time, so a Familiar file never breaks if a custom avatar is temporarily missing.
  - `draftPrompt()` includes custom species IDs alongside built-ins when drafting a new Familiar.

### 5.2 IPC & Preload (`src/shared/ipc/contract.ts`, `src/preload/`)
- `avatars:list` → `{ avatars: CustomAvatarFile[]; broken: BrokenCustomAvatar[] }`
- `avatars:save` → `(spec: CustomAvatarFile) => AvatarRegistrySnapshot`
- `avatars:delete` → `(id: string) => AvatarRegistrySnapshot`
- `avatars:open-dir` → `() => void` (opens `~/.kleron/avatars/` in the OS file manager)
- Event broadcast `avatars:changed` → `AvatarRegistrySnapshot`

### 5.3 Renderer (`src/renderer/src/stores/avatarRegistry.ts`)
- Hydrates once on boot via `avatars:list` and subscribes to `avatars:changed`.
- Exposes `allSpecies` (built-in 14 + custom) and `resolveSpecies(id)` (falls back to `SPECIES.cat`).
- `renderAvatar()`, `accentFill()`, `FamiliarAvatarPicker.vue`, and `rasterizeAvatar.ts` read from `resolveSpecies(id)` so custom species work seamlessly across Hub tiles, Kanban chips, chat headers, settings, and Discord PNG uploads.

---

## 6. Agent MCP Tools (`src/main/kleron-tools/avatars.ts`)

Registered in `src/main/kleron-tools/index.ts` (gated by `familiar.enabled`):

| Tool | Approval | Purpose |
|---|---|---|
| `kleron_avatar_list` | None (read-only) | Returns built-in species IDs, installed custom species (and any broken files), plus the compact `100×100` layer/class/anchor authoring contract so any agent can design a valid species without reading Kleron source code. |
| `kleron_avatar_preview` | None (creates artifact) | Accepts a candidate `CustomAvatarFile` spec, validates & sanitizes it, and publishes a self-contained HTML contact-sheet artifact showing all 7 expressions, 96/48/32/24/16px badge crops, light & dark UI, midnight fur, and live 2.5D gaze. Returns the artifact `id` so the agent can visually inspect via `kleron_screenshot_artifact` and iterate. |
| `kleron_avatar_save` | **User approval required** | Validates, sanitizes, and atomically writes `~/.kleron/avatars/<id>.json`. Triggers immediate live reload into the picker and any Familiar wearing that species. |
| `kleron_avatar_delete` | **User approval required** | Removes `~/.kleron/avatars/<id>.json` (refuses built-in IDs). |

---

## 7. User Authoring UX

### Phase A — Picker Integration (ships with the registry)
In `src/renderer/src/components/panels/familiar/avatar/FamiliarAvatarPicker.vue`:
- Render built-in 14 animals first, followed by a **Custom** group (when any exist) with a delete button (`UContextMenu` / hover action) and broken-file `UAlert` if any JSON failed validation.
- Action bar under the animal list:
  - **Import JSON…** (file picker → validates, sanitizes, previews, saves via `avatars:save`)
  - **Open folder** (`avatars:open-dir`)
  - **Design with agent** (opens/seeds a chat prompt asking the agent to design a custom animal using `kleron_avatar_preview` + `kleron_avatar_save`)

### Phase B — Visual Avatar Studio (optional follow-up)
A modal/panel workshop for users who draw in Inkscape/Figma (matching [[spec-familiar-avatar]] §11):
- Import an SVG with named `ears`, `head`, `detail` groups (auto-mapping colors or assigning semantic classes).
- Live sliders for `eyeY`, `eyeDX`, `eyeScale`, `mouthY`, `mouthScale`, `blushDX`, `blushY`, `crop` (`[cy, r]`), and `z` overlaid on a 100×100 guide grid with real-time 7-expression + 16/24/32px preview before saving.

---

## 8. Testing & Verification

- Unit tests for `sanitizeAvatarSvg`: strips `<script>`, `<foreignObject>`, `on*`, `javascript:`, `<image>`, raw hex fills, unknown classes, oversized payloads, and excessive node counts while preserving valid geometry.
- Unit tests for `CustomAvatarRegistry`: load, live reload on file add/edit/unlink, collision rejection against built-in IDs, broken JSON handling without throwing, atomic save & delete.
- Unit tests for `renderAvatar()` fallback when a custom species is missing.
- MCP tool tests for `kleron_avatar_list`, `kleron_avatar_preview`, and `kleron_avatar_save` approval gating.
