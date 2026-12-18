# WISP design system

Every screen (the phone app and the TV big screen) is built from one set of tokens in `public/tokens.css`.
Components in `style.css` (phone) and `tv.css` (TV) use **only** these tokens.
`python3 tools/check-design.py` checks the rules below and fails if any is broken.

The one exception: `live.html`, the page for emergency contacts, keeps a plain system font so it is quick to read in a hurry.

## Rules

1. **Even numbers only.** Every size, space, border and offset is an even number of pixels.
2. **Font sizes are multiples of 8.** Line heights are even.
3. **No single-digit values**, except the pixel unit:
   - `--px` is 2px. It is used for borders and outlines.
   - `--px2` is 4px. It is used for the corner notch, the bevel, inset shadows and small offsets.

   These two tokens are the only single-digit values.
4. **Colours only through roles.** Raw hex and rgba values appear only in `tokens.css`. Components use the `--c-*` roles, never the `--p-*` palette.
5. **No inline styles** in the scripts, except values that come from game data:
   - `left` and `width` on timelines
   - ping `opacity`
   - `--wm-h` (the wordmark height)
   - `--p` (the SOS hold progress)
6. **Sprites at whole-number scales.** Sprites are always drawn at 1×, 2× or 3× their size, so every pixel stays square. Every sprite has even dimensions.
7. **Motion moves in steps, like the sprites.**
   - Use `--step-ui` (`steps(4)`) for interface motion.
   - Use `--step-sprite` (`steps(8, jump-none)`) for sprite sheets.
   - Express durations in `--frame` units (100ms each), or use `--dur-*`.

Unitless numbers (opacity, z-index, ratios), percentages and durations aren't sizes, so rules 1–3 don't apply to them.

## Tokens

### Pixel and shape

| Token | Value | Use |
|---|---|---|
| `--px` | 2px | Borders, outlines, small offsets |
| `--px2` | 4px | Corner notch, bevel, inset, thick borders |
| `--notch` | `none` | Boxes are flat squares (the Figma redesign). Set it back to a stepped clip-path to bring cut corners back everywhere |
| `--pixel-circle` | clip-path | Round buttons (SOS) as stepped circles |
| `--bevel` / `--bevel-pressed` / `--inset` | `none` | Kept as tokens; the redesign is flat |
| `--text-shadow` | 2px hard shadow | Headings and the wordmark |
| `--glow-wisp` | drop-shadow | Burning flames only |

### Colour roles

The roles are grouped by what they colour.

| Group | Roles |
|---|---|
| Surfaces | `--c-bg`, `--c-surface`, `--c-raised`, `--c-scrim`, `--c-scrim-light` |
| Lines | `--c-border` (steel, most boxes), `--c-border-strong` (slate: safety inputs, counts), `--c-border-soft` (segmented controls, steppers) |
| Text | `--c-text`, `--c-text-soft`, `--c-text-dim` (help text), `--c-text-faint` (placeholders), `--c-on-accent` |
| Selection | `--c-select` (the chosen option in a segmented control) |
| Field errors | `--c-error-bg`, `--c-error-line` (dashed border), `--c-error-text` |
| Wisps (hiders) | `--c-wisp`, `--c-wisp-2`, `--c-wisp-soft`, `--c-wisp-line`, `--c-wisp-shadow` |
| Wanderers (seekers) | `--c-wander`, `--c-wander-line` |
| Safe | `--c-safe`, `--c-safe-soft` |
| Danger and SOS | `--c-danger`, `--c-danger-soft`, `--c-danger-line`, `--c-danger-text`, `--c-danger-ink`, `--c-danger-bg`, `--c-danger-deep` |
| Other | `--c-qr`, `--c-media`, `--c-shadow`, `--c-mist`, `--c-sky` |

Green means safe and red means danger. No other part of the interface uses either colour.

### Type

There are two fonts:

- **WISP Display** (Windows Command Prompt) for headings, labels and numbers.
- **WISP Body** (Pokemon Fire Red) for reading text.

Both fonts sit on a 16-unit grid.

| Role | Phone | TV ≥800px tall | TV ≥1400px tall | Use |
|---|---|---|---|---|
| `--type-giant` | 96/96 | 128/128 | 192/192 | TV clock, join code |
| `--type-hero` | 64/64 | 96/96 | 144/144 | Results ("Wisps win") |
| `--type-title` | 48/56 | 64/72 | 96/104 | Role badge, room code |
| `--type-heading` | 32/40 | 48/56 | 64/72 | Screen and dialog headings |
| `--type-tagline` | 32/32 | 32/32 | 32/32 | "stay unseen" under the wordmark (body font) |
| `--type-subhead` | 24/32 | 32/40 | 48/56 | Section headings (PLAYERS, PLAY AREA…), clock, SOS buttons |
| `--type-label` | 16/24 | 24/32 | 32/40 | Buttons, player names, card titles, links, map labels |
| `--type-caption` | 16/24 | 24/32 | 32/40 | Hints and notes (sentence case) |
| `--type-body-l` | 24/24 | 24/24 | 24/24 | A label that leads a row ("Room Code") |
| `--type-body` | 16/16 | 32/40 | 48/56 | Inputs, settings and one-line text (TV: bigger) |
| `--type-para` | 16/24 | 32/40 | 48/56 | Help and hint paragraphs: the same size as body, with room between lines |
| `--type-read` | 24/32 | 32/40 | 48/56 | Longer reading: how-to-play cards, dialogs, the offline SOS screen |

The TV uses the same values as the phone below 800px of height (a laptop).

Letter spacing:

- `--track-label` (.08em) for labels.
- `--track-code` (.2em) for room codes.

### Space, sizes, layers

The TV swaps in bigger space, size and icon values at 800px and 1400px of height. The token names stay the same.

| Group | Tokens | Phone values |
|---|---|---|
| Space | `--sp-1` to `--sp-7` | 12, 16, 24, 32, 48, 64, 96 |
| Control heights | `--h-xs`, `--h-sm`, `--h-md`, `--h-lg` | 24, 32, 48, 56. Home and lobby controls are 32 (the Figma design); in-game actions, dialogs and SOS are 48 and 56 |
| Icons | `--icon-xs`, `--icon-s`, `--icon-m`, `--icon-l`, `--icon-xl` | 12, 16, 24, 32, 48 |
| Widths | `--w-content`, `--w-dialog`, `--w-wide` | 560, 360, 720 |
| Lobby map | `--map-lobby` | 176 |
| Layers | `--z-map-ui`, `--z-float`, `--z-sos`, `--z-modal`, `--z-toast` | 10, 20, 30, 40, 60 |

## Components

**Buttons.** The default button is secondary.

| Variant | Use |
|---|---|
| `.fill` | Cyan fill (Join) |
| `.upper` | Capitals with label tracking (JOIN, START AND DRAW WANDERERS) |
| `.go` | Big in-game primary (Show my catch QR code) |
| `.ghost` | No fill |
| `.danger` | Danger action |
| `.safe` | Marks someone safe |
| `.white` | Call 112, on the SOS sheet |
| `.coral` / `.seek` | Wanderer accent (moonlight) |

**Field errors.** `.ferr` sits right under its field: a dashed red box, cleared as soon as you type.

**Inputs.**

- Text inputs and selects.
- `.codein` for room codes.
- `.seg` for a segmented choice.
- `.step` for a − / + stepper.
- Sliders (`input[type=range]`): steel track, cyan up to the thumb (`--fill`, set by `fillRanges()`).

**Chips and tags.**

- `.chip`, and `.chip.warn` for warnings.
- `.role.hider`, `.role.seeker` and `.role.spectator`.
- `.badge` for the role reveal.

**Containers.**

- `.card`, `.modal`, `.sheet`, `.banner`
- `#sos` (the SOS sheet)
- `.toast`

**Map labels.** Use `.lb` with a tone class:

- `.t-wisp`
- `.t-wander`
- `.t-dim`
- `.t-danger`
- `.t-safe`

**Brand.**

- `.wordmark` is 146 × 92. Set its height with `--wm-h`. Add `.out` to snuff the flame.
- `.lockup` is the wordmark plus the tagline.
- `.credits`

**Sprites** (`tools/make-sprites.py` draws them all):

- The flame (`.pxflame`, 8 frames).
- The snuff sequence (8 frames).
- Markers: `wander`, `you`, `ping`, `ping-red`, `sos`, `resp`, `dot`, `start`, `caught`.
- Lobby: `crown` (the host), `leave` and `invite` icons (`.ico`).
- Game modes: `beacon` (a brazier; `.beacon.lit` adds the flame) and `exit` (a gate), as map markers and `.howico` icons.

**Utilities.**

- `.mt-1`, `.mt-2`, `.mt-3` for top margin.
- `.full`, `.fit`, `.grow` for width.
- `.dialog-w` and `.w-num`.

Use a utility rather than an inline style.

## Motion and sound

- **Entry:** `introWisp()` (wisp-map.js). A dim wordmark waits; a wisp drifts in from the bottom, wanders and settles on the i, and the letters light up (`.unlit` → `.lit`). The rest of the screen fades in after. Once per page load; reduced motion skips it; a tap finishes it.
- **Pixel effects:** `pixfx.js` draws on one canvas (`.pixfx`, `--z-fx`) at one canvas pixel per 8 screen pixels, scaled up with `image-rendering:pixelated`, and moves one step every `--frame`. Colours come from the `--c-*` roles. Every effect is skipped under reduced motion.
  - Screen changes: the new screen shows through night-coloured blocks that drop away in five frames (`dissolve`).
  - Being caught: red blocks burst from the middle and the screen shakes. Making a catch, being relit, lighting a beacon: bursts in the matching colours.
  - Head start: big 5-4-3-2-1-GO digits pop in the middle (`.pxcount`). Release, glimpse events and abilities: a ring of blocks (`ring`).
  - Zone closing: a two-pixel stepped shake of the map (`.shake`).
  - Game over: falling blocks for the winners (`confetti`), a cold rain for the losers. The TV shows the confetti too.
  - Events over the map (`.evfx`): fogfall is a 4px mist dither in drifting banks, lost signal is jumping snow with a rolling band, moonlight a stepped wash from the top.
  - Results: stats roll through random digits before they settle; awards land two frames apart; dialogs open like an iris (`@keyframes iris`).
- **Game sounds:** chiptune effects synthesised in app.js (`sfx(name)`), no audio files. Players can switch them off under Your safety. The SOS alarm and walkie-talkie voices always play, and a silent-SOS sender's phone stays quiet.

## Adding something new

1. Need a size? Use a space, height or icon token. If none fits, add a token to `tokens.css` (even, ≥ 10).
2. Need a colour? Add a palette value (`--p-*`) and a role (`--c-*`) for it. Then use the role.
3. Need a new kind of text? Map it to one of the eight type roles first. Add a new role only if none of them fits.
4. Run `python3 tools/check-design.py`.
