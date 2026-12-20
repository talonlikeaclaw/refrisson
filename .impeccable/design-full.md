---
name: Refrisson
description: A private, self-hosted household assistant with cited answers and readable, reversible memory.
colors:
  shell: "#123B2E"
  shell-deep: "#0C2A20"
  shell-ink: "#F4F1EA"
  ground: "#F4F1EA"
  ground-raised: "#FAF8F3"
  surface: "#FFFEFA"
  ink: "#15201D"
  muted: "#475851"
  border: "rgba(18, 59, 46, 0.16)"
  border-strong: "rgba(18, 59, 46, 0.32)"
  aqua: "#4FB3BF"
  amber: "#E0A83A"
  violet: "#7C6BB0"
  source-memory-ink: "#135C65"
  source-web-ink: "#744A06"
  source-note-ink: "#4A3D85"
  dark-ground: "#0D1513"
  dark-ground-raised: "#111C18"
  dark-surface: "#16231F"
  dark-ink: "#F1F5F2"
  dark-muted: "#B9C9C2"
  dark-shell: "#0B241D"
  dark-source-memory-ink: "#7FD3DC"
  dark-source-web-ink: "#F0C06C"
  dark-source-note-ink: "#C9BDF0"
typography:
  headline:
    fontFamily: "Work Sans Variable, Work Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Work Sans Variable, Work Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "JetBrains Mono Variable, JetBrains Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.7rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.08em"
rounded:
  control: "12px"
  panel: "16px"
  composer: "18px"
  send: "14px"
  pill: "999px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "24px"
  space-6: "32px"
components:
  button-primary:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.shell-ink}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "44px"
  button-default:
    backgroundColor: "{colors.ground-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "44px"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.source-note-ink}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "44px"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "18px"
  composer-input:
    backgroundColor: "{colors.ground-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "12px"
    height: "48px"
  composer-shell:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.composer}"
    padding: "8px 10px 10px"
  chip-toggle:
    backgroundColor: "{colors.ground-raised}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "44px"
  source-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
---

<!-- Captured from apps/web/src/styles/tokens.css and the current web components. -->

# Design System: Refrisson

## Overview

**Creative North Star: "The Sunlit Carafe"**

Refrisson is a working household assistant seen through a clear glass carafe on a pale stone counter. A deep bottle-green shell frames the app. The ground stays pale stone. Answers sit in plain ink. Light passing through the interface gathers into caustic ribbons that trace each source back to the reply.

The material is glass, but the behaviour is a tool. Navigation, composer, memory review, and source rows stay conventional and legible on a phone. The world enters through four channels only: a bottle-green and stone palette, crisp workhorse type, a calm working density, and one signature move — provenance drawn as caustic ribbons from inline citation beads into source rows.

**Key Characteristics:**

- Bottle-green shell against pale stone ground, with aqua, sun amber, and violet as role-bound signal light.
- Translucent glass panels with crisp rims and restrained soft-touch depth; no glass under body text.
- Provenance as caustic ribbons: aqua for Memory, amber for Web, violet for Notes and conflict or Forget signals.
- Standard web/PWA controls and navigation; expression never obscures the task.
- Solid fallback tokens for reduced transparency, and a dark counterpart that keeps contrast.

## Colors

Palette strategy: Committed. A deep bottle-green shell owns the app frame. A pale stone ground carries the conversation. Aqua, sun amber, and violet are committed signal colours, never scattered decoration.

### Primary

- **Bottle Green** (#123B2E): app shell, header, bottom dock, and primary text actions on light ground. Owns the frame of every screen.
- **Aqua Glass** (#4FB3BF): active state, Memory source ribbons, active citation bead, and focus accent (paired with a solid dark outline). Carries "this source is live and used" in provenance.

### Secondary

- **Sun Amber** (#E0A83A): Web source ribbons, pending memory proposal rim, and review-due state.
- **Violet** (#7C6BB0): Notes source ribbons and markers (always paired with the NOTE label, never colour alone).
- **Danger Red** (#B3261E light, #FF9D94 dark): destructive actions only — delete credential, passkey, session, memory, note, or history. Proposal dismissals use the neutral Quiet/Default style, not Danger.

### Neutral

- **Stone** (#F4F1EA): main working and reading ground; the counter under the glass.
- **Ink** (#15201D): primary body text on Stone and light glass surfaces.
- **Dark theme:** ground #0D1513, raised #111C18, surface #16231F, ink #F1F5F2, muted #B9C9C2, shell #0B241D. Source ink tokens lighten to #7FD3DC (memory), #F0C06C (web), and #C9BDF0 (note) for contrast. Muted text stays #475851 on light stone and #B9C9C2 on dark surfaces.

**The Signal-Only Colour Rule.** Aqua, amber, and violet appear only where they carry meaning: a source kind, active state, review status, conflict, or focus. Chrome, headings, and message text stay Bottle Green or Ink.

**The Solid Text Rule.** Body text, composer input, and button labels never sit on a translucent or blurred surface without an opaque backing that meets contrast. Glass sits behind or beside them, not under them.

## Typography

Type character: a clear humanist grotesk for conversation and controls; a tabular monospaced voice for citation numbers, dates, review windows, and source metadata. The pairing should feel like clean appliance lettering and measured counter labels: calm, precise, and readable at phone size.

Resolved pairing: **Work Sans Variable** for conversation and controls, **JetBrains Mono Variable** for citation numbers, dates, labels, model chips, and source metadata. Both load from Fontsource as self-hosted `woff2` files.

### Hierarchy

- **Conversation text:** body size with a comfortable reading line-height; readable on a phone and never below the 16px input floor.
- **Source metadata:** tabular monospaced figures for citation numbers, review dates, and status; fixed width so rows do not shift while streaming.
- **Labels:** small uppercase or condensed tags for source kind (`MEMORY`, `NOTE`, `WEB`) with wide tracking; never used for body prose.

**The Fixed-Figure Rule.** Dates, citation numbers, and review windows use tabular figures so an updating row never reflows.

## Layout

Mobile-first, one primary column: app bar, scrolling conversation, composer, then bottom dock with Chat, Memory, Notes, and Settings. The bottle-green header and dock frame the conversation; work areas remain conventional. Desktop widens the conversation column and moves primary navigation to a side rail. Source rows and the memory manager use extra width for metadata, never for multi-column prose.

Resolved layout: spacing scale 4, 8, 12, 16, 24, and 32px. Conversation column max width 760px. The side rail appears at 900px and is 232px wide. The bottom dock uses a 64px content height plus the safe-area inset. The composer keeps 48px controls and 16px input text.

**The One-Hand Rule.** Primary actions — composer, send, stop, citation open, memory confirm — sit within thumb reach on phones. Navigation keeps a 44pt target floor and inputs stay at 16px.

## Elevation & Depth

Depth is glass over stone. Translucent panels sit a step above the ground with a crisp 1px light rim, a soft ambient shadow, and a subtle inner highlight. Pressed states compress inward with a restrained inset shadow, never a bounce. Caustic ribbons are flat light, not shadows. With reduced transparency on, every glass panel becomes an opaque tone with a visible border. With reduced motion on, streaming glints and ribbon movement become instant state changes.

**The Crisp Rim Rule.** Every glass surface carries a 1px rim or border so structure survives without blur, high contrast, or motion.

## Shapes

Soft, rounded glass forms: generous corner radii on panels and composer, pill-shaped citation beads and status tags, and ribbon paths that curve like light through water. The bottle-green shell reads as a structured container, not a rounded blob; source rows keep clear alignment so they scan quickly. Avoid ornamental refraction patterns on controls.

Resolved radii: panels and source shelves 16px, controls and source rows 12px, composer 18px, send button 14px, beads and status tags pill-shaped. Panels use an opaque surface plus a 1px rim and soft depth, so body text never sits on unbacked blur. Feedback badges and fields share the same rim language.

## Components

Controls stay standard and familiar; the Carafe world enters through the shell, materials, provenance shelf, and signal-light roles. Every interactive control meets the 44px target floor unless it is an inline citation bead, which carries a 10px hit-area extension.

### Buttons
- **Shape:** 12px radius, 44px minimum height, 14px horizontal padding, inline-flex with a 6px icon gap.
- **Primary:** Bottle Green fill with shell-ink text and a matching 1px border; hover deepens to `shell-deep`; disabled drops to 50% opacity.
- **Default:** `ground-raised` fill with ink text and a 1px `border-strong` rim; hover moves to `ground`.
- **Quiet:** Transparent fill with the shared rim; used for dismissal and secondary actions beside a primary action.
- **Danger:** Transparent fill with a danger-red-mixed rim and danger-red text; reserved for destructive deletes, always paired with a text label and never colour alone.
- **Send:** 48px square with a 14px radius, Bottle Green fill, shell-ink icon, and a restrained 0.96 pressed scale; disabled dims to 42% opacity.

### Cards and Panels
- **Shape:** 16px radius, 18px internal padding, 10px gap between rows.
- **Surface:** Opaque `surface` backing with a 1px `border` rim and `shadow-panel`; glass sits around the panel, never under body text.
- **Content:** Panels hold an optional uppercase mono `.panel-label`, a 1.1rem heading, and muted body copy capped at 65ch. Settings groups use fieldset semantics and wrap chip choices in an 8px gap.

### Inputs and Fields
- **Composer input:** `ground-raised` fill, 12px radius, 48px minimum height, 12px padding, and 16px text that never drops below the mobile readability floor; transparent border with the global focus ring.
- **Proposal edit field:** Same fill, radius, 12px padding, and 16px text, with a `border-strong` rim and a 64px minimum height for multi-line editing.
- **Choice controls:** Pill-shaped 44px labels on `ground-raised`; a checked choice shifts to a Bottle Green rim with a 10% shell tint and uses the native checkbox accent.

### Composer
- **Shell:** `surface` fill, 18px radius, 8px top and 10px side/bottom padding, 1px `border-strong` rim, and `shadow-panel`; the composer is the dominant action at the bottom of the conversation column.
- **Controls:** Search and scope toggles use 44px pill chips; an enabled search chip carries the aqua Memory rim and a 16% aqua tint, while the incognito composer chip uses the violet rim and `source-note-ink`.
- **Layout:** The text field and send button share one bottom-aligned row with an 8px gap; the composer column caps at 760px.

### Chips and Tags
- **Shape:** Pill radius with 0 12px padding and 44px minimum height for interactive chips; non-interactive metadata chips are compact 30px pills.
- **Style:** `ground-raised` backing, 1px `border`, and ink text; active or pressed chips change border and tint rather than becoming a solid saturated block.
- **Signal tags:** Source kinds (`MEMORY`, `NOTE`, `WEB`) use 0.66rem uppercase mono with 0.08em tracking and the matching source ink colour; the colour always travels with the word.

### Navigation
- **Mobile dock:** Bottle Green shell with a subtle top highlight, four equal destinations, 56px link height, 12px radius, and the safe-area inset below. Each link stacks a 20px icon over a 0.7rem label; the current page uses a 10% light tint and an aqua icon, never colour alone.
- **Desktop rail:** Appears at 900px, 232px wide, with a 1px light divider and 46px links in a 6px vertical stack; the active link mirrors the dock treatment.
- **Top bar:** Bottle Green shell with the brand mark and title row; the brand mark is a 30px `ground` tile with a 9px radius and aqua rim. Page-title and shell controls use shell ink; the model chip is a compact mono pill on `shell-deep`.

### Provenance Shelf and Citation Beads
- **Citation beads:** Inline pill buttons, 24px minimum size, 24px hit extension, 0.72rem mono numerals, and a tinted fill from the source beam colour; the active bead gains an ink rim and a 1px beam-colour outline.
- **Shelf:** 16px radius `ground-raised` panel with a 1px `border` rim, `shadow-soft`, and 12px padding; an SVG ribbon layer sits behind source rows and draws one active caustic trace at a time.
- **Source rows:** 12px radius `surface` rows with 10px 12px padding inside the 56px toggle, a 28px circular index badge, uppercase mono kind label beside tabular metadata, and an ink title. The active row shifts its border toward the beam colour; detail blocks use `ground` backing with 10px radius and 8px internal gap.
- **Rule:** The ribbon uses aqua for Memory, amber for Web, and violet for Notes. Reduced motion removes movement; reduced transparency and solid mode remove shadows and blur without removing the 1px rims.

### Memory Proposal
- **Shape:** 16px radius `surface` card with `shadow-panel` and 14px padding; the pending state uses a 55% amber-mixed rim to distinguish an editable proposal from a settled card.
- **Labels:** An uppercase mono 0.7rem proposal label uses `source-web-ink`; settled cards fall back to the neutral border and a quiet status treatment.
- **Actions:** Confirm uses the primary button, Edit uses the quiet button, and Forget uses the isolated danger treatment with its own text label.

## Do's and Don'ts

### Do:

- **Do** keep controls standard and familiar: buttons, tabs, inputs, selects, and navigation read as web/PWA controls.
- **Do** keep Bottle Green as the shell and Stone as the working ground in the light theme.
- **Do** pair every colour signal with a text label or icon: source kind, review due, conflict, Forget.
- **Do** provide solid fallbacks for reduced transparency and a dark counterpart that preserves contrast.
- **Do** draw provenance as caustic ribbons tied to numbered inline citation beads, with one active trace at a time.

### Don't:

- **Don't** put body text, composer input, or controls on unbacked blur.
- **Don't** scatter aqua, amber, and violet as decoration or use them for body text.
- **Don't** let glass, shimmer, or caustic motion obscure state, delay reading, or run when reduced motion is set.
- **Don't** render conflicts by colour alone; add a visible mark and text.
- **Don't** turn the working chat shell into a decorative glass object; the world serves the task.
