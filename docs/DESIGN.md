# Design system

Cairn follows the **Vercel-minimal** brief (monochrome ink, Geist, pill controls, hairline borders, almost no shadow) applied to the soft, card-based layout of a calm daily planner. The goal: quiet enough to open every morning, precise enough to trust with money.

Tokens live in `src/styles.css` (`:root` / `[data-theme='dark']`).

## Colour

| Role | Light | Dark | Use |
|---|---|---|---|
| `--canvas` | `#F4F4F2` | `#0B0B0B` | Page background (warm off-white so white cards lift without shadow) |
| `--surface` | `#FFFFFF` | `#141414` | Cards, inputs, menus |
| `--surface-2/3` | `#F7F7F5` / `#EFEFEC` | `#1A1A1A` / `#222` | Inner wells, tracks, tiles |
| `--ink` | `#171717` | `#EDEDED` | Text, primary buttons, active pills |
| `--ink-2/3/4` | `#4B5563` `#6B7280` `#A3A3A3` | | Secondary text, metadata, placeholders |
| `--border` | `#E7E7E4` | `#262626` | Hairlines |
| `--done` | `#6B9B78` | `#7FB48C` | The one “positive” accent: ticks, streaks |
| `--info` | `#DBEAFE` / `#1D4ED8` | | “Now” and announcement chips |
| `--stone-1…5` | pastel sage, peach, rose, stone, mist | deep variants | Today's cairn + legend only |

Status colours (`--danger`, `--warn`, priority dots) always come with a word or icon, never colour alone.

### Chart palette

Categorical slots in fixed order (never cycled; slot 9+ folds into neutral “Other”). Validated with the dataviz checker: lightness band, chroma, CVD separation (worst adjacent ΔE 11.8 light / 10.1 dark) and 3:1 contrast on the dark surface `#141414`.

| Slot | Light | Dark |
|---|---|---|
| 1 | `#257de0` | `#338ced` |
| 2 | `#f47230` | `#e76624` |
| 3 | `#00b894` | `#00a888` |
| 4 | `#f2a600` | `#d28e05` |
| 5 | `#ee7fac` | `#e24d8b` |
| 6 | `#008a17` | `#0aac23` |
| 7 | `#6a4ce2` | `#9887ef` |
| 8 | `#ec4647` | `#eb6263` |

Money categories pick a slot; the colour follows the category everywhere (stacked bar, legend, where-it-went bars, expense dots). Values and labels stay in text inks; colour marks identity only. Light-mode slots 2–5 sit under 3:1 contrast, so every chart that uses them shows visible labels or a legend.

## Typography

Geist Variable (UI), Geist Mono (codes, tokens). Self-hosted.

| Style | Size / line | Weight | Tracking |
|---|---|---|---|
| Hero greeting | 40/44 | 500 | −0.045em |
| Hero number | 64/64 | 500 | −0.06em |
| Page title | 28/32 | 500 | −0.04em |
| Card title | 15/20 | 600 | −0.01em |
| Body | 14/20 | 400 | 0 |
| Meta / notes | 12–12.5 | 400 | 0 |
| Labels & buttons | 12.5–13.5 | 500 | 0 |

Numbers use tabular figures.

## Shape, space, depth

- Radius: cards 20, wells 12, small 8, **pills fully round** (buttons, chips, segmented, inputs, nav).
- Spacing: 14px grid gaps, 18px card padding, generous hero (28/32).
- Depth: 1px hairline + a 1px/2% shadow. Overlays (dialogs, menus, toasts) are the only elevated layer.
- Motion: 150–250 ms ease-out rises; respects `prefers-reduced-motion`.

## Components

| Component | Notes |
|---|---|
| Top nav | Glass pill bar; active = black pill. Mobile: floating bottom bar (Today, Work, Calendar, Money, More) |
| Card | Title left, count meta right, black round **+** for add |
| Check | 22px circle, fills sage when done; strikes the label |
| Item row | Check · time · title/note · actions (⋯) that fade in on hover (always visible on touch) |
| Segmented | Day/Week, Month/Week, Routine/Products |
| Chips | Selectable pills with a colour swatch (priority, category) |
| Dialog | Centered on desktop, bottom sheet on mobile; built from a field schema (`showForm`) |
| Menu | ⋯ popover with destructive items in red, separated |
| Toast | Black pill with **Undo** after deletes/check-offs |
| Charts | Thin marks, 4px rounded bar tops, dashed recessive grid, hover tooltip, one axis |

## Accessibility

Semantic buttons with labels for every icon; `role=checkbox/switch/dialog/menu` where custom; visible focus ring; keyboard: ⌘K palette, Esc closes, arrows in the palette; colour never the only signal; table view for charts in Insights; respects dark mode and reduced motion.
