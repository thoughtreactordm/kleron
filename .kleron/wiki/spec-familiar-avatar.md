---
title: 'Spec: Familiar avatar'
created: '2026-10-27T17:23:21.576Z'
updated: '2026-10-27T17:23:21.576Z'
---
# Spec: Familiar avatar

Workstream: **WS31 Familiar** (not yet carded). Status: **tabled 2026-10-27**. The design was explored in four throwaway prototypes and the direction below was settled with the user. Nothing has been built in the app. Parent spec: [[spec-familiar]].

## 1. Premise

Familiar has a name and a role and nothing visual beyond a `i-lucide-cat` icon. The avatar gives it a face: a small, cute familiar animal whose expression shows what Familiar is doing (idle, asleep, working, needs you, done, failed, denied). It is a status indicator with charm, not a persona.

## 2. Decisions

| # | Topic | Decision | Source |
|---|---|---|---|
| A1 | Subject | **Witch's familiar animals**, not people or robots. Human-like and robot-like faces are out. | user |
| A2 | Lineup | **cat, owl, toad, wyrmling, raven, bat, hedgehog, will-o'-wisp.** Rat and hare are cheap extras if more are wanted. | user |
| A3 | Faces only | Heads only. **No poses or limbs.** State shows through eyes, brows and mouths. | user |
| A4 | Style | The **soft, flat, rounded** style: fur fills, pale muzzle and inner ears, no outline by default. | user |
| A5 | Rejected styles | **Sci-fi** (faceted, low-poly, glowing) is out. **Humanoid fantasy folk** (goblin, orc, troll, treant, dwarf) are out; only the wyrmling and the wisp survived from the fantasy set. | user |
| A6 | Customization | Species, fur color (palette name), tone, eye color. Name and role stay as they are. | user, exploration |
| A7 | Small sizes | At **32px and below**, zoom into the face and **clip to a circle**. Ears may be clipped; some species keep their ear bases. | user |
| A8 | Badge background | **None** by default. Dark fur is the exception (§6.3). | user |
| A9 | Working expression | Soft, relaxed lids, eyes slightly larger than the shared size, a peek that **subtly scales the eye being looked toward**, and a mouth that **shifts and tilts away from that eye**. No tongue: it didn't read across sizes. | user |
| A10 | "No persona" (spec-familiar D1) | **Open.** A look plus state-driven expressions sit close to persona. The proposed amendment is "a name, a role and a look; it shows run state only, with no speech or personality text." | open |

## 3. Layer model

Each avatar is one SVG in a 100×100 design box (viewBox `-4 -4 108 108` so outlines aren't clipped). Layers, in paint order:

| Layer | Owner | Contents |
|---|---|---|
| `base` | species | ears, crest, spikes, horns, head silhouette, in paint order |
| `detail` | species | muzzle, nose, beak, fangs, eye whites or discs, warts, whiskers |
| `blush` | shared | two cheek ellipses (opacity per expression) |
| `face` | shared | `eyes`, `brows`, `mouth` |
| `extras` | shared | sweat drop, zzz |

**The key property: expressions are shared across species.** A species only supplies its head and a few anchor points. The same 7 eye shapes, 7 mouths and 3 brows are positioned and scaled onto every head. N species and M expressions cost N + M pieces of art, not N × M.

### 3.1 Species definition

```ts
interface FamiliarSpecies {
  id: FamiliarSpeciesId
  base: string            // SVG markup, class-based fills (see 3.3)
  detail: string
  eyeY: number            // eye centre height
  eyeDX: number           // half the eye spacing
  eyeScale: number        // shared eye size multiplier
  browLift?: number       // brow height above the eye, × eyeScale (default 9.5)
  mouthY: number | null   // null = no mouth (owl, raven: beak instead)
  mouthScale?: number     // default 1; toad is 2
  blushDX: number
  blushY: number
  zzz: [x: number, y: number]
  crop: [cy: number, r: number]   // badge circle, centred on x = 50
  miniEye?: number        // eye boost when drawn small without the crop (default 1.5)
  faceOnLight?: boolean   // face sits on a pale patch (hedgehog, wisp): keep dark ink on dark fur
  sway?: boolean          // whole base sways (wisp)
  defaults: { color: PaletteName; eye: EyeColor; tone?: Tone }
}
```

### 3.2 Expression kit

Shared pieces are drawn around (0, 0) at roughly eye radius 5 and mouth width 10.

| Piece | Variants |
|---|---|
| Eyes | `open`, `wide` (two highlights), `focus` (soft lidded), `sleep` (‿), `happy` (^), `squeeze` (> <, mirrored on the right), `flat` (–) |
| Mouths | `omega` (ω), `sleepy`, `hum` (small soft curve), `o`, `smile` (open, with tongue), `wobble`, `frown` |
| Brows | `raised`, `worried`, `annoyed` (drawn for the left eye, mirrored for the right) |
| Extras | `blush` (opacity), `sweat`, `zzz` |

### 3.3 Fill classes

Species art never hard-codes colors. It uses classes that map to CSS variables:

| Class | Variable | Source |
|---|---|---|
| `fur` | `--fur` | palette[tone.fur] |
| `shade` | `--shade` | palette[tone.shade] |
| `light` | `--light` | palette[100] |
| `nose` | `--nose` | rose-400 (rose-700 on rose or pink fur) |
| `beak` | `--line` | palette[tone.line] |
| `tusk` (fangs) | fixed ivory with a `--line` stroke | |
| `ink-fill`, `ink-stroke` | `--ink` | palette[900], or pale ink on dark fur |
| `eye-fill` / `pupil` | `--eye` / `--pupil` | ink, or the iris color plus a dark pupil |
| `mouth-fill` | `--mouth` | ink, or a dark interior on dark fur |
| `sil` | outline target | stroke `--line` when the outline is on or the fur is dark |

## 4. State mapping

The expression is derived from data the Familiar store already has. **No new state.**

| Expression | Familiar state | Eyes | Mouth | Extras |
|---|---|---|---|---|
| Idle | nothing queued | open, blinks | omega | light blush |
| Asleep | off, or outside uptime | sleep | sleepy | zzz |
| Working | a run in progress | focus, ×1.15, peek | hum, shifts | — |
| Needs you | approval queued, or a run parked | wide, blinks | o | raised brows |
| Done | run finished, or approval granted | happy | smile | stronger blush |
| Failed | run errored | squeeze | wobble | worried brows, sweat |
| Denied | policy blocked a call | flat | frown | annoyed brows |

**Precedence** when several apply: needs you > failed > working > idle > asleep.

**Reactions** are short overrides of about 1.8 s that then fall back to the base state. They come from events already on the inbox and run feeds:

| Event | Reaction |
|---|---|
| approved | done |
| denied | denied |
| run failed | failed |
| new approval | needs you |

## 5. Motion

All motion is CSS keyframes on inner groups. **All of it turns off under `prefers-reduced-motion`**, and the zzz stays visible as a static glyph.

| Motion | Spec |
|---|---|
| Blink | `scaleY(.08)` at 96% of a 5.2 s loop, random negative delay per avatar |
| Peek (Working) | 3.6 s loop. Eyes translate −1.6 / +1.4. The near eye scales to **1.06** and the far eye to **0.95**. |
| Mouth (Working) | Same timing as the peek, translating ±1.2 and rotating ∓7°, away from the enlarged eye |
| Swap | 0.2 s scale and fade on the `face` group when the expression changes |
| Sway (wisp) | `skewX` from −3° to +2.5°, 2.8 s, origin at the bottom centre |

CSS transforms override SVG `transform` attributes, so animated groups must be wrapped in groups that carry no transform attribute.

## 6. Sizes

### 6.1 Badge (≤ 32px)

- The viewBox is set to the species' `crop` circle (`50 − r, cy − r, 2r, 2r`) with a matching `clipPath`.
- Mouth, brows and blush stay. The zzz is dropped.
- Cat, rabbit and bear-style heads raise and widen the crop so the ear bases show at the top edge. That keeps similar heads distinguishable.
- At ≤ 20px, strokes thicken (eye 3.2, thin 2.8) and whiskers are hidden.

### 6.2 Without the crop

Mini mode (≤ 24px) keeps the whole head, drops the mouth, brows and extras, and enlarges the eyes by `miniEye`. It is kept as a fallback, but the badge is preferred.

### 6.3 Backdrop

The default is none. Dark (midnight) fur at badge size gets a lifted disc (`--light`) anyway, because it disappears on the dark UI otherwise.

**Known weak spot:** the black cat and the raven at 16px. Revisit with a stronger disc or a brighter rim at the smallest size.

## 7. Color

- **Palette:** Tailwind palette names, matching how the theme derives colors elsewhere: amber, orange, rose, pink, violet, indigo, sky, teal, emerald, lime, stone, slate, plus **midnight**.

- **Tone:**

  | Tone | fur | shade | line |
  |---|---|---|---|
  | Pastel | 300 | 400 | 700 |
  | Soft (default) | 400 | 500 | 800 |
  | Rich | 500 | 700 | 900 |

- **Midnight:** near-black fur. Its 700–900 entries act as a lighter rim outline, and the rim is always on. Ink becomes pale (`#ece8f4`), and the open mouth gets a dark interior with a pale stroke. Solid-ink eyes aren't allowed on it; they default to amber. Species with `faceOnLight` keep dark ink.

- **Eye color:**
  - `ink` (solid, the default for most species) or an iris: amber, lime, emerald, sky, violet or rose.
  - Iris eyes get a vertical pupil and a thin dark rim. Highlights stay white.

**Species defaults:**

| Species | Fur | Eyes | Tone |
|---|---|---|---|
| cat | midnight | amber | soft |
| owl | stone | ink | soft |
| toad | lime | amber | rich |
| wyrmling | violet | amber | soft |
| raven | midnight | violet | soft |
| bat | violet | rose | rich |
| hedgehog | amber | ink | rich |
| wisp | teal | ink | pastel |

## 8. Species notes

| Species | Identity at badge size | Notes |
|---|---|---|
| cat | ear wedges, nose, whiskers (hidden ≤ 20px) | crop `[50, 34]` |
| owl | eye discs, beak | no mouth; eyes ×1.3 |
| toad | eye bumps with whites, warts, wide mouth | mouth ×2 |
| wyrmling | snout, nostrils, forehead scales | horns in `light` |
| raven | crest base, long beak | no mouth; weak at 16px on midnight |
| bat | ear bases, fangs | fangs sit under the mouth line |
| hedgehog | spike fringe, pale face | `faceOnLight` |
| wisp | flame shoulders, pale core | `faceOnLight`, `sway`, soft halo |

## 9. Data and settings

- **Store:** add `avatar` JSON to the Familiar store's `familiar` table, next to the name and role: `{ species, color, eye, tone }`. It is user-level, like the rest of the Familiar identity.
- **Setup:** the first-run name-and-role step gains a species picker, fur swatches and eye swatches. Picking a species applies its defaults.
- **Settings:** the same controls go in `SettingsFamiliar.vue`. Any `familiar.avatar.*` settings key is `tier: 'ungated'` as a sub-setting of `familiar.enabled`.
- **Shared types:** `FamiliarAvatar`, `FamiliarSpeciesId` and `EyeColor` in `src/shared/familiar/types.ts`.

## 10. Implementation sketch

- **Species and kit data** in one module, for example `src/renderer/src/components/panels/familiar/avatar/`. Species art lives as SVG strings or small per-species components.
- **`FamiliarAvatar.vue`** takes `species`, `color`, `eye`, `tone`, `expression` and `size` props and switches to the badge at 32px or less. It is one component for every surface. Unique ids for `clipPath` come from Vue `useId()`.
- **`useFamiliarExpression()`** derives the base expression from the familiar store (§4 precedence) and layers reactions from inbox and run events.
- **Surfaces:**
  - FamiliarPanel header (the cat icon there today)
  - kanban assignee chip and the compact card title icon (`KanbanCard.vue`)
  - inbox notices and toasts
  - brief header
  - **Later:** tray badge and OS notifications. They need PNGs rendered on the main side, one per state.
- **Styling:** the avatar is SVG, so its fill classes are the exception to "no scoped CSS". Keep them in one stylesheet beside the component.

## 11. Art contract (for hand-drawn art)

If the placeholder geometry is replaced with art drawn in Inkscape:

- **One file per species,** with three named layers: `base`, `detail` and a guide layer for anchors (eye centres, mouth centre, blush, crop circle).
- **Fills use the §3.3 classes,** not literal colors, so recoloring keeps working.
- **The expression kit is a separate file,** drawn around (0, 0) at the §3.2 sizes. Either half can be replaced independently.

## 12. Prototypes

The prototypes are local and gitignored, under `.claude/prototypes/`, and were viewed as Kleron artifacts:

| File | What it shows |
|---|---|
| `familiar-familiars.html` | **The chosen direction**, implementing this spec |
| `familiar-avatar.html` | Original animals: cat, fox, rabbit, bear, owl, frog |
| `familiar-fantasy.html` | Fantasy folk (rejected except the wyrmling) |
| `familiar-scifi.html` | Sci-fi animals (rejected) |

## 13. Open questions

1. Amend spec-familiar D1 (A10)?
2. Fix for the 16px dark-fur weak spot (§6.3).
3. Does the user draw the final art, or is the placeholder geometry polished?
4. Add rat and hare?
5. Show the avatar in the chat transcript for Familiar-authored messages, or keep it to the panel and status surfaces?
