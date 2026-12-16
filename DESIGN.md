---

name: Refrisson
description: A private, self-hosted household assistant with cited answers and readable, reversible memory.
---

<!-- Resolved during the M0 bootstrap from the seeded world. Re-run $impeccable document as components grow. -->

# Design System: Refrisson

## Overview

**Creative North Star: "The Sunlit Carafe"**

Refrisson is a working household assistant seen through a clear glass carafe on a pale stone counter. A deep bottle-green shell frames the app. The ground stays pale stone. Answers sit in plain ink. Light passing through the interface gathers into caustic ribbons that trace each source back to the reply.

The material is glass, but the behaviour is a tool. Navigation, composer, memory review, and source rows stay conventional and legible on a phone. The world enters through four channels only: a bottle-green and stone palette, crisp workhorse type, a calm working density, and one signature move — provenance drawn as caustic ribbons from inline citation beads into source rows.

**Key Characteristics:**

- Bottle-green shell against pale stone ground, with aqua, sun amber, and rose as role-bound signal light.
- Translucent glass panels with crisp rims and restrained soft-touch depth; no glass under body text.
- Provenance as caustic ribbons: aqua for Memory, amber for Web, rose for Notes and conflict or Forget signals.
- Standard web/PWA controls and navigation; expression never obscures the task.
- Solid fallback tokens for reduced transparency, and a dark counterpart that keeps contrast.

## Colors

Palette strategy: Committed. A deep bottle-green shell owns the app frame. A pale stone ground carries the conversation. Aqua, sun amber, and rose are committed signal colours, never scattered decoration.

### Primary

- **Bottle Green** (#123B2E): app shell, header, bottom dock, and primary text actions on light ground. Owns the frame of every screen.
- **Aqua Glass** (#4FB3BF): active state, Memory source ribbons, active citation bead, and focus accent (paired with a solid dark outline). Carries "this source is live and used" in provenance.

### Secondary

- **Sun Amber** (#E0A83A): Web source ribbons, pending memory proposal rim, and review-due state.
- **Rose** (#C25B73): Notes source ribbons, conflict markers, and destructive or Forget signal (always paired with an icon and text label).

### Neutral

- **Stone** (#F4F1EA): main working and reading ground; the counter under the glass.
- **Ink** (#15201D): primary body text on Stone and light glass surfaces.
- **Dark theme:** ground #0D1513, raised #111C18, surface #16231F, ink #F1F5F2, muted #B9C9C2, shell #0B241D. Source ink tokens lighten to #7FD3DC (memory), #F0C06C (web), and #EDA0B3 (note) for contrast. Muted text stays #475851 on light stone and #B9C9C2 on dark surfaces.

**The Signal-Only Colour Rule.** Aqua, amber, and rose appear only where they carry meaning: a source kind, active state, review status, conflict, or focus. Chrome, headings, and message text stay Bottle Green or Ink.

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

## Do's and Don'ts

### Do:

- **Do** keep controls standard and familiar: buttons, tabs, inputs, selects, and navigation read as web/PWA controls.
- **Do** keep Bottle Green as the shell and Stone as the working ground in the light theme.
- **Do** pair every colour signal with a text label or icon: source kind, review due, conflict, Forget.
- **Do** provide solid fallbacks for reduced transparency and a dark counterpart that preserves contrast.
- **Do** draw provenance as caustic ribbons tied to numbered inline citation beads, with one active trace at a time.

### Don't:

- **Don't** put body text, composer input, or controls on unbacked blur.
- **Don't** scatter aqua, amber, and rose as decoration or use them for body text.
- **Don't** let glass, shimmer, or caustic motion obscure state, delay reading, or run when reduced motion is set.
- **Don't** render conflicts by colour alone; add a visible mark and text.
- **Don't** turn the working chat shell into a decorative glass object; the world serves the task.
