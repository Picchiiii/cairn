# Design system

Cairn follows the **Vercel-minimal** brief (monochrome ink, Geist, pill controls, hairline borders, almost no shadow) applied to the soft, card-based layout of a calm daily planner. The goal: quiet enough to open every morning, precise enough to trust with money.

Tokens live in `src/styles.css` (`:root` / `[data-theme='dark']`).

## Themes

Appearance is set per device (`src/lib/theme.ts`, stored in `localStorage` as `cairn.appearance`) and applied as attributes on `<html>`:

| Attribute | Values | Effect |
|---|---|---|
| `data-theme` | `light` / `dark` (resolved from mode, with *system* following the OS) | Base ink and surfaces |
| `data-palette` | `paper` (default), `sage`, `rose`, `ocean`, `sand`, `lilac`, `contrast` | Re-tints canvas, surfaces, borders, inks and the default accent. Each has a light and a dark block |
| `--accent` / `--on-accent` | 8 swatches, each with a light and a dark value chosen for ≥ 4.5:1 contrast with its text | Buttons, active pills, links, focus |
| `--ui-scale` | 0.85-1.3 | Text size (`zoom` on `body`) |
| `data-density` | `comfortable` / `compact` | `--pad` and `--gap` used by cards, grids and stacks |
| `data-motion` | `full` / `reduced` | Turns off animations (the OS reduce-motion setting is always respected too) |

Rules for new palettes:
- Keep the structure: canvas → surface → surface-2/3 → border → ink-1…4.
- Keep body text at ≥ 7:1 and secondary ink at ≥ 4.5:1 on the surface.
- Chart slots and status colours do **not** change with the palette, so meanings stay stable.
- *High contrast* drops shadows and uses a 3px solid focus ring.

## Layout

- **Desktop:** a 236px sidebar grouped into Plan, Body, Mind and Life, with quick add (⌘K) at the top and the account and sync status at the bottom.
- **Phone (< 820px):** a top bar plus a floating glass bottom bar with four chosen sections and **More**, which opens a grid sheet.
- **Public pages** (landing, download, legal) use a centred 1120px column, a glass top nav and hairline feature grids.
- **Auth** uses a split layout: a brand panel with the stone cairn on the left and the form on the right. Below 860px it collapses to the form only.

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

Money categories pick a slot; the colour follows the category everywhere (stacked bar, legend, where-it-went bars, expense dots). Values and labels stay in text inks; colour marks identity only. Light-mode slots 2-5 sit under 3:1 contrast, so every chart that uses them shows visible labels or a legend.

## Typography

Geist Variable (UI), Geist Mono (codes, tokens). Self-hosted.

| Style | Size / line | Weight | Tracking |
|---|---|---|---|
| Hero greeting | 40/44 | 500 | −0.045em |
| Hero number | 64/64 | 500 | −0.06em |
| Page title | 28/32 | 500 | −0.04em |
| Card title | 15/20 | 600 | −0.01em |
| Body | 14/20 | 400 | 0 |
| Meta / notes | 12-12.5 | 400 | 0 |
| Labels & buttons | 12.5-13.5 | 500 | 0 |

Numbers use tabular figures.

## Shape, space, depth

- Radius: cards 20, wells 12, small 8, **pills fully round** (buttons, chips, segmented, inputs, nav).
- Spacing: 14px grid gaps, 18px card padding, generous hero (28/32).
- Depth: 1px hairline + a 1px/2% shadow. Overlays (dialogs, menus, toasts) are the only elevated layer.
- Motion: 150-250 ms ease-out rises; respects `prefers-reduced-motion`.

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

## Link previews and public URLs

- On the website, the pages people share have clean URLs: `/download`, `/privacy`, `/terms`, `/cookies`, `/signup`, `/login`. Everything else uses hash routes (`/#/today`). The router keeps the address bar canonical, so copying it always gives the clean link. The Android app always uses hash routes.
- Each shareable page has its own title, description and 1200x630 PNG preview (Open Graph + Twitter card), so WhatsApp, LinkedIn, X and others show the right card. The text lives in `scripts/share-meta.json`. `npm run build` writes `dist/<page>.html` from it (`scripts/share-pages.mjs`), and `vercel.json` rewrites each clean URL to its file.
- After changing `share-meta.json`, regenerate the images with `python scripts/og_images.py` (Playwright) and commit `public/og/*.png`. `npm test` checks that every page has a title, a description and a correctly sized PNG.
- Writing style: use "-" instead of em or en dashes everywhere (UI copy, docs, legal pages, release notes). `npm test` fails on long dashes.
