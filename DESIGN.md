# Project FOMO Design System

Reading this as: personal expense and Malaysia LHDN tax-relief PWA for Malaysian earners, in an editorial Malaysian fintech ledger style, dial ENERGY 2 / RHYTHM 2 / MOTION 1.

Dial: ENERGY 2 / RHYTHM 2 / MOTION 1

## Brand Identity and Mood

Project FOMO is a local-first Ringgit ledger and LHDN tax relief tracker. Instead of decorative neon dashboards, its visual language draws from Malaysian banknote paper, printed accounting folios, and modern retail banking slips. Every view centers on one primary financial figure or decision, backed by tabular Ringgit alignment and statutory LHDN relief caps.

## Color System (Verified WCAG 2.2 AA and AAA)

Core palette (2 core neutral families + 1 deliberate Ringgit Jade accent):

### Light Mode (Warm Banknote Alabaster)
- `--bg-canvas`: `#F7F5F0` (warm paper ground)
- `--bg-surface`: `#FFFFFF` (ledger card surface)
- `--bg-subtle`: `#EFECE4` (inset control and meter track)
- `--text-primary`: `#141917` (16.32:1 on canvas, 17.78:1 on surface)
- `--text-secondary`: `#46524D` (7.49:1 on canvas, 8.16:1 on surface, 6.91:1 on subtle)
- `--border-subtle`: `#D5D0C5` (structural divider)
- `--border-strong`: `#76827D` (3.99:1 on surface, 3.66:1 on canvas for interactive control boundaries)
- `--accent`: `#0B6B4F` with `#FFFFFF` label ink (6.50:1)
- `--accent-soft`: `#E3F2EC` with `#084F3A` ink (8.30:1)
- `--warn-bg` / `--warn-text`: `#FEF3E2` / `#8F4700` (6.23:1, used at 80% wallet limit)
- `--danger-bg` / `--danger-text`: `#FDECEC` / `#A61B1B` (6.58:1, used at 100% wallet limit and errors)

### Dark Mode (Obsidian Slate Ledger)
- `--bg-canvas`: `#0E1311`
- `--bg-surface`: `#161E1B`
- `--bg-subtle`: `#202B27`
- `--text-primary`: `#F2F5F3` (17.08:1 on canvas, 15.48:1 on surface)
- `--text-secondary`: `#A8B8B0` (9.06:1 on canvas, 8.21:1 on surface, 7.07:1 on subtle)
- `--border-subtle`: `#283631`
- `--border-strong`: `#6E8278` (4.15:1 on surface for interactive control boundaries)
- `--accent`: `#2CC990` with `#082219` label ink (7.87:1)
- `--accent-text`: `#4ADEAA` (9.97:1 on surface, 8.58:1 on subtle)
- `--warn-bg` / `--warn-text`: `#291F0B` / `#FBBF24` (9.71:1)
- `--danger-bg` / `--danger-text`: `#2C1215` / `#FCA5A5` (9.19:1)

## Typography

- **UI and Editorial Headings (`Plus Jakarta Sans`)**: Chosen for high x-height legibility on compact mobile screens and warm humanist proportions suited to Southeast Asian financial interfaces.
- **Figures and Statutory Caps (`IBM Plex Mono`, `tabular-nums`)**: Chosen strictly for Ringgit (`RM`) amounts, percentages, dates, and recovery day counts so columns align to the decimal point without jitter.

## Written Decisions (R-31)

- **Why this color palette**: Warm alabaster paper and Ringgit jade reference Malaysian currency notes while achieving >6.5:1 text contrast in both light and dark modes.
- **Why this layout**: Each tab opens with one focal summary strip (net spend, relief cap claimed, wallet capacity, or recovery days) followed by actionable ledger rows or controls, avoiding multi-chart dashboard clutter.
- **Why this typography**: Plus Jakarta Sans keeps dense category labels readable at 13px to 15px, while IBM Plex Mono aligns `RM` figures vertically in ledger lists and tax schedules.
- **Why this spacing**: A tighter mobile scale (`16px` container padding, `12px` row rhythm) preserves screen real estate above the bottom dock, expanding to `24px` to `32px` editorial margins on tablet and desktop.
- **Why use cards**: Surface cards group wallet folios (which carry cover photography and limit bars) and isolate primary calculation summaries from flat ruled transaction lists.
- **Why this radius system**: `16px` on wallet folios and modals evokes physical bank cards, `10px` on buttons and inputs distinguishes interactive controls, and `4px` on progress tracks marks data bars; pill shapes are avoided as a universal default.
- **Why this shadow treatment**: Shadows appear only on the floating bottom navigation dock and active modal dialogs to mark true z-axis elevation; page cards rely on crisp 1px borders.
- **Why these icons**: Custom geometric 1.75px ledger icons in `Icons.tsx` represent specific actions (ledger book, card folio, LHDN shield/stamp, recovery abacus, cloud sync) rather than decorative sparkles or generic icon walls.
- **Why this motion**: Motion stays at Dial 1 (150ms state transitions on hover, focus, and dialog open, disabled under `prefers-reduced-motion: reduce`) so expense entry feels instantaneous.
