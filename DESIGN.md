---
name: Proctor
description: A dashboard that posts every agent tool-call decision like a safety sign.
colors:
  ink: "#14140F"
  ink-2: "#3A3933"
  ink-3: "#5E5C55"
  ground: "#F5F4EF"
  plate: "#FFFFFF"
  plate-2: "#FBFAF6"
  rule: "#DDDBD2"
  rule-2: "#C9C6BB"
  wash: "#ECEAE3"
  caution: "#FFC72C"
  caution-wash: "#FFF4D1"
  danger: "#C8102E"
  danger-text: "#A50D26"
  danger-wash: "#FBE7EA"
  safe: "#00843D"
  safe-text: "#006B32"
  safe-wash: "#E3F3EA"
  notice: "#0057B8"
  notice-text: "#004A9C"
  notice-wash: "#E4EEF9"
  warning: "#FF6A13"
  warning-wash: "#FFEADB"
  rail-ink-2: "#B3B1A8"
  rail-rule: "#2C2B25"
typography:
  display:
    fontFamily: "'Barlow Condensed', 'Barlow', system-ui, sans-serif"
    fontSize: "2.75rem"
    fontWeight: 700
    lineHeight: 0.95
    letterSpacing: "-0.005em"
  numeral:
    fontFamily: "'Barlow Condensed', 'Barlow', system-ui, sans-serif"
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1
    fontFeature: "'tnum' 1"
  signal:
    fontFamily: "'Barlow Condensed', 'Barlow', system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.06em"
  headline:
    fontFamily: "'Barlow Condensed', 'Barlow', system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    letterSpacing: "0.035em"
  body:
    fontFamily: "'Barlow', system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "'Barlow Condensed', 'Barlow', system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    letterSpacing: "0.05em"
  mono:
    fontFamily: "'JetBrains Mono', ui-monospace, 'Cascadia Code', Consolas, monospace"
    fontSize: "0.78125rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: "2px"
  md: "3px"
  lg: "5px"
spacing:
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "20px"
  s-6: "24px"
  s-8: "32px"
  s-10: "40px"
  s-12: "48px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.plate}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.ink-2}"
  button-danger:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.danger-text}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "36px"
  button-danger-hover:
    backgroundColor: "{colors.danger-wash}"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "36px"
  button-quiet-hover:
    backgroundColor: "{colors.wash}"
  button-plain:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "36px"
  input:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "38px"
  nav-link:
    backgroundColor: "transparent"
    textColor: "{colors.rail-ink-2}"
    rounded: "{rounded.md}"
    padding: "9px 12px"
  nav-link-current:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink}"
  count-tag:
    backgroundColor: "{colors.caution}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "1px 8px"
  mark-held:
    backgroundColor: "{colors.caution}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.sm}"
    padding: "2px 7px 2px 5px"
  mark-deny:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.plate}"
    rounded: "{rounded.sm}"
    padding: "2px 7px 2px 5px"
  mark-allow:
    backgroundColor: "{colors.safe}"
    textColor: "{colors.plate}"
    rounded: "{rounded.sm}"
    padding: "2px 7px 2px 5px"
  mark-redact:
    backgroundColor: "{colors.notice}"
    textColor: "{colors.plate}"
    rounded: "{rounded.sm}"
    padding: "2px 7px 2px 5px"
  mark-blocked:
    backgroundColor: "{colors.warning}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "2px 7px 2px 5px"
  sign:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
  sign-band-caution:
    backgroundColor: "{colors.caution}"
    textColor: "{colors.ink}"
    typography: "{typography.signal}"
    padding: "9px 14px 8px 12px"
  sign-panel:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.ink}"
    padding: "14px 16px 16px"
  table-plate:
    backgroundColor: "{colors.plate}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
---

# Design System: Proctor

## Overview

**Creative North Star: "The Posted Sign"**

Proctor is a wall of enamel safety signage put to work on agent tool calls. Every decision is posted the way ANSI Z535 and ISO 7010 post a hazard: one signal word, one colour, one plain sentence, and a pictogram that carries the meaning on its own. Everything that is not a decision stays in sign-white and sign-black, so the five safety colours are rare enough to be read at a glance from a dashboard docked beside an editor.

The density is operational: compact 13.5px table rows, a five-cell stat strip, a 24-hour histogram, and held calls posted at full sign weight above all of it. Structure comes from ink rules (a 2px rule under every page title, a 1.5px ink rule under every table head) and from flat white plates on a warm off-white ground, not from cards floating on shadows. Type is condensed and industrial where a sign would print words, and plain humanist sans everywhere a person reads.

The world refuses the category default: no neutral dark console, no KPI tile grid, no approval hidden in a modal. A held call is a sign on the page, decided with A and R.

**Key Characteristics:**
- Sign-white ground (#F5F4EF) with white plates and a sign-black rail.
- Five ANSI safety colours, each bound to one decision outcome and never used alone.
- Barlow Condensed for signal words, numerals, titles; Barlow for UI; JetBrains Mono for machine text.
- 2px ink-bordered signs with a coloured band and a white panel.
- One four-segment ink risk ramp, used everywhere risk appears.
- One reveal (a clip-path unroll) and one row wash; reduced motion collapses both.

## Colors

A warm neutral sign-white and sign-black system with five saturated safety colours held in reserve for decisions.

### Primary
- **Sign Black** (ink): Body text, page-title rules, sign borders, the Approve button, filled risk segments, the selected nav item's text and the rail itself. The rail, `caution-ink` and `warning-ink` all resolve to this value.
- **Sign White** (ground): The page ground, and the rail's text colour and current-item fill.

### Secondary (the safety colours, decision-only)
- **Caution Yellow** (caution): A call held for a person. CAUTION sign bands, held marks, the pending-approvals count on the rail and "Needs you" count tag. Caution Wash (caution-wash) tints a held row in the live table.
- **Danger Red** (danger): Denied, rejected, timed out. DANGER bands, deny marks, the Reject button's border, stopped bars in the histogram, high scanner severity, a broken chain. Danger Text (danger-text) is the AA-safe red for words on light plates; Danger Wash backs Reject hover and broken-integrity plates.
- **Safe Green** (safe): Allowed and approved. Green outcome bands, allow marks, allowed bars in reports. Safe Text for verdict words on plates.
- **Notice Blue** (notice): Redacted. NOTICE bands and redact marks. Notice Text for words on plates.
- **Warning Orange** (warning): Output withheld by the scanner. WARNING bands, blocked marks, medium scanner severity.

White (plate) is the text colour on danger, safe and notice; sign black is the text colour on caution and warning.

### Neutral
- **Ink Two** (ink-2): Secondary text, field labels, primary-button hover.
- **Ink Three** (ink-3): Tertiary text, column heads, ledes, meta lines, dim mono.
- **Plate White** (plate): Every surface a person reads from: signs, tables, inputs, the stat strip.
- **Warm Plate** (plate-2): Sticky table heads, hovered and open rows, expanded payload rows.
- **Hairline** (rule): 1px plate borders and row dividers.
- **Strong Hairline** (rule-2): Input and quiet-button borders, empty risk segments, keycap borders.
- **Wash** (wash): Hover fill for quiet controls, tool-name chips, the running state and the fresh-row flash.
- **Rail Grey** (rail-ink-2) and **Rail Rule** (rail-rule): Unselected nav text and dividers on the black rail.

### Named Rules
**The Decision-Only Rule.** A safety colour appears only where a call was decided, is waiting to be decided, or is the control that decides it. Navigation, chrome and data that is not a decision stay ink on white.

**The Never-Alone Rule.** Every safety colour is paired with its pictogram and its word (CAUTION, DANGER, WARNING, NOTICE, or the outcome). A coloured swatch without both is a defect.

## Typography

**Display Font:** Barlow Condensed 600/700 (with Barlow, system-ui)
**Body Font:** Barlow 400/500/600 (with system-ui, Segoe UI)
**Label/Mono Font:** JetBrains Mono 400/500 (with ui-monospace, Consolas)

**Character:** Barlow Condensed is the stencil of the sign shop: tall, narrow, industrial, used where a sign would print. Barlow is its readable sibling for running UI, and JetBrains Mono marks anything a machine wrote.

### Hierarchy
- **Display** (700, 44px, 0.95): Page titles ("Live", a tool key on Call detail), always sitting on the 2px ink rule. 36px at ≤900px.
- **Numeral** (700, 32px, 1): Stat-strip values, with a 13px Barlow unit after them. The 28px sign countdown and 24px integrity headline sit in the same face.
- **Signal** (700, 24px, 1, 0.06em, uppercase): The signal word on a sign band, followed by a 15px/600 uppercase sub-word (APPROVAL NEEDED, DENIED).
- **Headline** (700, 20px, 0.035em, uppercase): Section titles ("Needs you", "Calls", "Why").
- **Body** (400, 15px, 1.45): Running UI. Ledes cap at 72ch; sign messages at 68ch, 17px.
- **Label** (600, 13px, 0.05em, uppercase): Table column heads, stat and fact labels. Decision marks use the same face at 13.5px.
- **Mono** (12–13px): Arguments, hashes, rule ids, tool keys, JSON. Ligatures off.

### Named Rules
**The Three Voices Rule.** Condensed is what the sign says, Barlow is what the person reads, mono is what the machine wrote. A rule id is always mono, inside a 1px ink-bordered tag.

**The Tabular Numerals Rule.** Counts, clocks and times use tabular figures so columns and countdowns do not jitter.

## Layout

A two-column shell: a 232px sticky black rail and a main column padded 32px top and 40px sides, with content capped at 1360px. Spacing follows a 4px grid (4 to 48px). Sections open 40px apart, with a 12px gap to their content.

The Live screen stacks: the title over its 2px rule; "Needs you" with up to three CAUTION signs in an auto-fill grid (min 380px); the stat strip (five stats at 1.55fr beside an hourly through/stopped histogram at 1fr); then the live calls table. A full-width approvals board stacks signs in a single column capped at 920px. Rows open in place (a peek row) rather than navigating away.

Responsive behavior, at the four shipped breakpoints:
- **≤1180px:** Detail grids and the stat strip go single-column; the histogram drops under the stats.
- **≤900px:** The rail becomes a sticky top bar (brand, scrolling nav with a 36px right-edge fade, status). Nav icons, upstream list and keyboard hints hide; a compact alert shows when an upstream is down. Main padding drops to 20px 16px. The stat strip becomes two columns.
- **≤700px:** Calls become two-line rows (time, tool, outcome mark; then agent and arguments), so the outcome never scrolls out of view. Sessions become two-line rows with counts in words. Ledger, rules and report tables scroll horizontally.
- **≤640px:** The top bar splits into two rows: brand and status, then the nav on its own rule.

### Named Rules
**The Outcome-In-View Rule.** At any width, a call's decision mark stays visible without horizontal scrolling.

## Elevation & Depth

Mostly flat. Plates sit on the ground with a 1px hairline; depth is carried by ink borders and the ground/plate contrast. Two shadows exist, and only signs, toasts and the sign-in plate use them.

### Shadow Vocabulary
- **Plate** (`0 1px 0 rgba(20,20,15,0.04), 0 2px 6px -2px rgba(20,20,15,0.1)`): A held CAUTION sign at rest. Decided signs drop it.
- **Lift** (`0 2px 4px -1px rgba(20,20,15,0.08), 0 12px 28px -10px rgba(20,20,15,0.28)`): The active (keyboard-targeted) sign, toasts, the sign-in plate.
- **Focus** (`0 0 0 2px plate, 0 0 0 4px ink`): The global focus ring: a white gap then an ink ring. On the rail the ring inverts to rail-ink.

### Named Rules
**The Active-Sign-Lifts Rule.** Only the sign that A and R will act on is lifted. Every other surface stays on the plane.

## Shapes

Square-shouldered enamel: small radii only. 2px for marks, count tags, rule tags and severity chips; 3px for buttons, inputs, nav items and keycaps; 5px for signs, tables, the stat strip and integrity plates. Borders carry the hierarchy: 2px ink on signs, the integrity plate, the policy try-it plate and the sign-in plate; 1.5px for controls and table-head rules; 1px hairline for passive plates and rows. Pictograms follow the sign standard: a triangle for caution and warning, a barred circle for prohibition, a filled circle for notice, a rounded square for a safe condition, drawn in one stroke weight with a knock-out cut in the band colour.

## Components

### Buttons
Blunt and decisive; the decision buttons are the only big ones.
- **Shape:** gently squared (3px), 36px tall, 1.5px border, 14.5px/600 Barlow.
- **Primary:** Sign Black with white text. Approve is primary, not green. Hover to Ink Two.
- **Danger:** White plate, Danger Text word, Danger Red border; hover fills Danger Wash. Reject uses it.
- **Quiet / Plain:** Transparent or white with a Strong Hairline border; quiet hovers to Wash, plain hovers to an ink border.
- **States:** Press nudges down 1px (80ms). Busy shows a 12px spinner. Disabled at 55% opacity. Inside a sign, decision buttons grow to 40px and share the width; keycaps (A, R) appear only on the active sign.

### Chips
- **Decision marks:** a 2px-radius plate in the outcome colour holding a 12px pictogram and an uppercase condensed word (13.5px/600). A large variant (19px/700) appears in detail views. Error marks are white with an inset ink ring; running marks are Wash with a spinning pictogram.
- **Filter chips:** white, 1px Strong Hairline, hover to ink.
- **Segmented control:** a 1.5px ink frame; the selected segment fills Sign Black.

### Cards / Containers
- **Corner Style:** 5px.
- **Background:** Plate White on the Sign White ground.
- **Shadow Strategy:** none for tables and the strip; see Elevation for signs.
- **Border:** 1px Hairline for tables and the stat strip; 2px ink for signs and integrity.
- **Internal Padding:** 14–16px.

### Inputs / Fields
- **Style:** 38px, white, 1.5px Strong Hairline, 3px radius. Labels 13px/600 Ink Two above the control.
- **Focus:** border goes to ink plus the global focus ring.
- **Error:** Danger Red border with a 13.5px Danger Text message.

### Navigation
The rail is a black sign plate: the condensed wordmark (26px) with a caution-triangle logo, then Live, Approvals, Sessions, Policy, Ledger, Reports at 15px/500 in Rail Grey. Hover lightens the text; the current item is an inverted plate (Sign White fill, ink text). Approvals carries a caution count tag. The foot holds connection, upstream health (mono names) and chain status. See Layout for the top-bar behavior.

### Caution Sign (signature)
A held call posted as a sign: a 2px ink border and 5px radius. The caution band has the triangle pictogram, CAUTION, APPROVAL NEEDED, and a 28px countdown at the right, separated from the panel by a 2px ink rule. The white panel holds a plain sentence ("Claude Code wants to run db.query"), the clamped mono arguments on a ground-tinted well, the rule id tag with its reason, a meta line saying what happens when the clock runs out, then Approve and Reject on A and R. Under the urgency threshold the clock turns Danger Text and ticks. Signs posted while the board is open unroll with the sign-reveal.

### Decision Sign (signature)
A decided call posted in the same frame without the resting shadow. The band carries the signal word (DANGER for denied, rejected or timed out; WARNING for withheld output; NOTICE for redaction) followed by the outcome word, or, for an allowed or approved call, a green band carrying the outcome word itself. The panel states the reason in 17px plain prose with the rule tag.

### Risk Meter
Four 4×11px segments, filled ink up to the level and Strong Hairline beyond, labelled for screen readers (and visibly in detail views). The same ramp appears in tables, peek rows and call detail.

### Ledger Guide Words
Like a dictionary's guide words, a 22px condensed heading names the span of entries in view (the first and last entry numbers, joined by an em dash) above the ledger table.

### Motion
- **Sign reveal** (360ms, `cubic-bezier(0.16, 1, 0.3, 1)`): the band is visible from the first frame and the panel unrolls beneath it through a clip-path inset. Only on signs posted while the board is open.
- **Fresh row** (2.4s, same ease): a new call's row fades from Wash to clear.
- **State motion:** the urgent clock ticks (1s steps), toasts rise 8px in 280ms, busy and running indicators spin.
- **Reduced motion:** every animation and transition collapses to 1ms, one iteration.

## Do's and Don'ts

### Do:
- **Do** spend caution, danger, safe, notice and warning only on decisions, pending decisions and the controls that make them.
- **Do** pair every safety colour with its pictogram and its word.
- **Do** post a held call as a CAUTION sign with band, countdown, plain request, rule and reason, then Approve and Reject on A and R.
- **Do** use Barlow Condensed for signal words, numerals, titles and labels; Barlow for UI text; JetBrains Mono for arguments, hashes and rule ids.
- **Do** put a 2px ink rule under every page title and a 1.5px ink rule under every table head.
- **Do** use the one four-segment ink risk ramp wherever risk appears.
- **Do** keep a call's decision mark in view at every width; collapse rows to two lines at ≤700px.
- **Do** limit motion to the sign reveal and the fresh-row wash, and collapse both under reduced motion.

### Don't:
- **Don't** use a neutral dark console, a KPI tile grid, or a modal for approvals.
- **Don't** show status by colour alone.
- **Don't** colour navigation, chrome or non-decision data with a safety colour.
- **Don't** make Approve green; it is the ink primary button.
- **Don't** round plates past 5px or add shadows to passive tables and strips.
- **Don't** invent a second risk scale or colour the risk ramp.
