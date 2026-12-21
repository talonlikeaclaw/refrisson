---
name: Refrisson
description: A private, self-hosted household assistant with cited answers and readable, reversible memory.
colors:
  shell: "#0F3A2C"
  shell-deep: "#08261D"
  shell-ink: "#F7F4EC"
  ground: "#ECE5D6"
  ground-raised: "#F7F3E9"
  surface: "#FFFDF8"
  ink: "#10201B"
  muted: "#42574F"
  border: "rgba(15, 58, 44, 0.16)"
  border-strong: "rgba(15, 58, 44, 0.30)"
  aqua: "#4FB3BF"
  amber: "#E0A83A"
  violet: "#7C6BB0"
  danger: "#B3261E"
  source-memory-ink: "#135C65"
  source-web-ink: "#744A06"
  source-note-ink: "#4A3D85"
  dark-ground: "#09130F"
  dark-ground-raised: "#0E1B16"
  dark-surface: "#14241E"
  dark-ink: "#F2F7F4"
  dark-muted: "#B6C9C1"
  dark-shell: "#0B2A21"
  dark-source-memory-ink: "#7FD3DC"
  dark-source-web-ink: "#F0C06C"
  dark-source-note-ink: "#C9BDF0"
typography:
  headline:
    fontFamily: "Work Sans Variable, Work Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.018em"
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
  control: "16px"
  panel: "24px"
  composer: "28px"
  send: "999px"
  chrome: "24px"
  pill: "999px"
spacing:
  space-1: "4px"
  space-2: "8px"
  space-3: "12px"
  space-4: "16px"
  space-5: "24px"
  space-6: "32px"
---

# Design System: Refrisson

## Overview

**Creative North Star: "The Sunlit Carafe, Refracted"**

Refrisson is a working household assistant inside a sunlit glasshouse. A deep Bottle Green shell frames a warm Stone work area, where one soft warm sunlight wash from the upper right and Bottle Green depth at the lower left give the frosted panels and real WebGL glass controls light to bend. The carafe remains the signature object: it appears in the desktop rail, the auth screen, and the empty chat, where its glass controls sit in front of it.

The material is liquid glass, but the behavior is a calm tool. Short and primary controls use the vendored Liquid Glass UI set for real refraction and spring motion. Long reading text and textareas sit on tinted glass panel backings with strong contrast. Secondary and quiet actions use matching CSS glass pills so the screen stays calm and light tints do not turn glossy.

- **Bottle Green shell, warm Stone counter, ambient signal light:** Aqua, Sun Amber, and Violet stay role-bound to source kinds, active states, review status, conflicts, and focus.
- **Real liquid glass controls:** Buttons, segmented tabs, toolbars, short inputs, switches, and selected cards come from the vendored Liquid Glass UI set through `LiquidControls`.
- **Frosted tinted panels:** Panels and lists use translucent paper-glass backing, 1px rims, inset highlights, and soft depth. Long text never sits on unbacked blur.
- **Solid fallback parity:** The Solid surfaces setting and reduced-transparency media replace WebGL glass and blur with opaque, bordered controls and panels.
- **Provenance as caustic ribbons:** Inline citation beads connect to source rows with one active aqua, amber, or violet ribbon.

## Colors

Palette strategy: Committed. Bottle Green owns the shell and primary actions, warm Stone owns the working ground, and Aqua, Sun Amber, and Violet carry signal meaning. The redesigned tokens use slightly deeper greens and warmer stone so translucent white glass and dark glass both read clearly.

### Primary

- **Bottle Green** (#0F3A2C): app shell, side rail, glass chrome, primary glass button fills, and primary text actions.
- **Deep Bottle** (#08261D): auth screen base, shadows, and dark glass depth.
- **Aqua Glass** (#4FB3BF): active Memory states, Memory ribbons, focus rings, and enabled chat-tool highlights.

### Secondary

- **Sun Amber** (#E0A83A): Web source ribbons, review-due state, and Web tool guide accents.
- **Violet** (#7C6BB0): Notes source ribbons, conflict markers, incognito highlights, and permanent-delete accents; always paired with a text label.
- **Danger Red** (#B3261E light, #FF9D94 dark): destructive controls only, always labelled.

### Neutral

- **Stone** (#ECE5D6): warm working ground with one soft warm sunlight wash and Bottle Green depth behind the frosted surfaces.
- **Surface** (#FFFDF8): opaque text backing; translucent panels mix toward this color so body text keeps contrast.
- **Ink** (#10201B): primary text on light panels. Muted text is #42574F.
- **Dark theme:** ground #09130F, raised #0E1B16, surface #14241E, ink #F2F7F4, muted #B6C9C1, shell #0B2A21. Dark glass panels mix toward the dark surface, and signal inks lighten for contrast.

**The Signal-Only Colour Rule.** Aqua, amber, and violet carry meaning only. Chrome, headings, and prose stay Bottle Green or Ink.

## Typography

Work Sans Variable carries conversation and controls; JetBrains Mono Variable carries citation numbers, dates, model chips, review windows, and source metadata. The pairing stays clean, humanist, and tabular where numbers update.

- **Conversation text:** 16px minimum, comfortable 1.6–1.7 line-height, never below the mobile input floor.
- **Headings:** tight tracking around -0.015em to -0.028em, balanced short titles.
- **Labels:** uppercase mono labels at 0.66–0.72rem with 0.06–0.09em tracking for source kind, status, and field labels.

**The Fixed-Figure Rule.** Dates, citation numbers, and review windows use tabular figures so rows never reflow.

## Layout

Mobile-first one-column work area: floating glass top capsule, scrolling content, glass composer, and glass bottom dock. On Chat the thread scrolls the full height beneath the top bar and History/New chat controls; content fades at the top margin and bottom edge instead of clipping at a hard line. Desktop adds a full-height translucent Bottle Green side rail with a collapsible 76px icon mode and the carafe anchored at the bottom. The top bar remains one glass row in the main column.

Spacing uses 4, 8, 12, 16, 24, and 32px. Conversation width is 760px; memory and settings use a 720px column; notes use a wider two-pane layout on desktop. The bottom dock keeps 64px content height plus safe-area inset. Phone primary actions stay in thumb reach.

**The One-Hand Rule.** Composer, send, stop, citation beads, and confirmation actions sit within thumb reach on phones. Navigation controls keep at least 44px targets and inputs keep 16px text.

## Elevation & Depth

Depth is liquid glass floating over sunlit stone. The working ground has a subtle fixed ambience: one soft warm sunlight wash from the upper right and Bottle Green depth at the lower left. Aqua, amber, and violet stay role-bound to signals. Panels, cards, and the composer use translucent paper tint plus backdrop blur, 1px light rims, inset highlights, and layered soft shadows.

Glass controls render a WebGL2 lens with specular rims, caustic highlights, and spring responses. Controls inside a floating GlassCard use tinted material so their own fill stays readable instead of sampling the dark shell behind the card. With reduced transparency or the Solid surfaces setting, the wrappers render standard buttons, tabs, inputs, and switches and the CSS theme removes blur, shadows, and ambient light. Reduced motion stills glass springs and transitions.

**The Crisp Rim Rule.** Every glass surface keeps a visible 1px rim or border so structure survives without blur, high contrast, or motion.

## Shapes

Liquid glass uses large, soft forms: 24px panels and review cards, 20–22px compact cards and inner rows, 28px composer and auth card, 16px fields/selects, and pill buttons, tabs, chips, and send controls. Glass controls and CSS glass pills keep at least a 44px target height, including compact actions and icon-only controls. The shell remains structured and calm; corners do not turn navigation into a blob.

## Components

### Vendored Liquid Glass Controls

`apps/web/src/components/liquid-glass/` contains verbatim copies of Bilal Gursen's MIT-licensed components and engine. `LiquidControls.tsx` wraps them and renders matching opaque fallbacks under solid surfaces.

- **LiquidButton / GlassButton:** composer Send/Stop, Notes New note, onboarding Create passkey, and other primary actions. The primary variant uses Bottle Green tinted glass. Quiet, surface, and danger variants render matching CSS glass pills so light tints stay calm. All controls keep at least a 44px target; icons sit with the label or as 48px icon-only glass circles.
- **LiquidActionButton / GlassActionButton:** the sign-in passkey commit. The arrow/key droplet floats apart at rest, melts into the body while pending, and shows the success check. One action button per screen.
- **LiquidTabs / GlassTabs:** theme selector, Memory status filter, Notes lifecycle filter, and conversation-history Active/Archived switch. Items are radio buttons in a segmented glass track; selection travels as a glass lens. Solid mode renders native radio labels in a bordered segmented track.
- **LiquidButtonGroup / GlassButtonGroup:** standalone PWA top-bar controls, Chat History/New chat toolbar, and composer Web search/Incognito toggles. Tinted surface groups sit on panels; shell groups sit on Bottle Green chrome. Items are plain buttons inside one glass body.
- **LiquidInput / GlassInput:** short text fields in sign-in recovery, first-run setup, settings credentials/invites/passkeys, and note titles/tags/capture fields. Tinted paper glass keeps nested fields readable; clearable text pinches a droplet clear button bearing the generic accessible name `Clear field`.
- **LiquidCard / GlassCard:** auth card, empty-chat tool guide card, and install hint. Cards use the glass layer's frosted bend with a CSS rim pseudo-element; solid mode swaps to an opaque card. Long forms and reading lists stay on ordinary CSS glass panels.
- **LiquidSwitch / Switch:** Settings "Use solid surfaces" toggle. The knob swells into a clear lens while crossing the track; solid mode renders a standard role-switch button with opaque track.

### CSS Glass Buttons and Panels

- **Standard buttons:** matching CSS glass pills with translucent surface fill, 1px rim, inset highlight, blur, hover lift, pressed inset shadow, and 48% disabled opacity. Primary uses Bottle Green; quiet uses translucent surface; danger uses a light red-tinted glass fill with danger text. Compact height is 44px.
- **Panels:** 24px radius, 20px padding, translucent surface mix, 1px rim, inset highlight, and panel blur. Memory review and capture inbox cards use the same material with slightly denser fill.
- **Inner rows and lists:** settings items, source rows, tool-guide rows, and history items use a lower-alpha surface mix without nested blur so hierarchy stays clear.
- **Composer:** 28px radius glass shell with 20px field radius, float lift, aqua focus halo, and a 48px tinted glass Send/Stop button. Web search and Incognito sit in one compact glass toolbar; active states tint aqua/violet and update their text labels. A chevron beside Send collapses the tool and meta rows to a compact input bar for more reading space, remembers the choice, and marks the toggle with a dot when a hidden tool is active.
- **Provenance shelf:** glass panel with caustic ribbon overlay, tinted citation beads, inner source rows, and signal-colour borders keyed to Memory/Web/Note. Active row shifts toward its beam colour; text never relies on colour alone.
- **Forms and selects:** native textareas, selects, and date controls use translucent field fills, 16px radii, inset rims, blur, and aqua focus halos. Auth control surfaces use the multi-line text input on a tinted glass backing.
- **Auth screen:** Deep Bottle Green with one soft warm sunlight glow, Bottle Green depth, and the large Sunlit Carafe behind a tinted 30px glass card. The primary action is a glass action button; the rest of the form uses glass inputs and CSS glass pills.
- **History sheet:** 86% tinted surface glass bottom sheet on phones with strong backdrop blur, 28px top corners, glass search pill, segmented tabs, and tinted active rows.

### Navigation and Chrome

- **Top bar:** one-row Bottle Green glass capsule with brand mark, page title, privacy chip, and shell-toned GlassButtonGroup for standalone Back/Refresh/Share controls. Glass reveals control words under pointer or keyboard focus. The header gives the title the room; the current model chip sits in the composer status row.
- **Side rail:** full-height translucent Bottle Green glass on desktop with soft bottle-green light at the bottom, circular glass collapse control, pill navigation links, active tint and inset highlight, and the carafe anchored below.
- **Bottom dock:** floating Bottle Green glass capsule with four pill links, 56px touch height, a sliding translucent glass lens for the active link, and aqua active icon. The lens springs between links and swells slightly while travelling; reduced motion snaps it in place. Hidden at desktop widths.

## Do's and Don'ts

### Do

- **Do** keep body text and long inputs on tinted panel backing with high contrast.
- **Do** use `LiquidControls` wrappers for every vendored component so solid surfaces remain accessible.
- **Do** preserve labels, roles, focus rings, 44px targets, and 16px mobile input text.
- **Do** use tinted material for glass controls nested inside a GlassCard.
- **Do** update the API CSP style hashes whenever a vendored component changes.
- **Do** pair every signal colour with a label, icon, or text.

### Don't

- **Don't** edit vendored files under `components/liquid-glass/`; customize through props, `className`, and tokens.
- **Don't** nest clear glass fields or buttons over a WebGL card; they lose backdrop sampling and contrast.
- **Don't** put long prose, textareas, or dense form grids directly on unbacked blur.
- **Don't** use aqua, amber, or violet as decoration or for body text.
- **Don't** let glass motion obscure state, delay reading, or run under reduced motion.
- **Don't** render conflicts or destructive actions by colour alone.
- **Don't** weaken the strict CSP with `'unsafe-inline'` or `'unsafe-eval'`.
