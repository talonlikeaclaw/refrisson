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
  danger: "#B3261E"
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
  chrome: "20px"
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
    textColor: "{colors.danger}"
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

# Design System: Refrisson

<!-- impeccable:design-map -->
Name: Refrisson
Colors: primary: shell #123B2E; interaction: aqua #4FB3BF; secondary: amber #E0A83A; tertiary: violet #7C6BB0; surface: surface #FFFEFA; neutral: ground #F4F1EA; accent: ink #15201D
Fonts: Work Sans Variable (headline, body); JetBrains Mono Variable (label)
Spacing: space-1 4px, space-2 8px, space-3 12px, space-4 16px, space-5 24px, space-6 32px
Radius: control 12px, panel 16px, composer 18px, send 14px, chrome 20px, pill 999px
North Star: "The Sunlit Carafe"
Rules:
- The Flat Ground Rule. The Stone ground, paper surfaces, panels, and auth screens use flat colour. Do not add ambient blobs, radial highlights, or decorative gradients to the ground or reading surfaces.
- The Liquid Glass Chrome Rule. Only the top bar and mobile bottom dock carry the translucent Bottle Green glass material: blur, a 1px specular rim, and soft depth shadow. Solid fallbacks replace it when transparency is reduced.
- The Signal-Only Colour Rule. Aqua, amber, and violet appear only where they carry meaning: a source kind, active state, review status, conflict, or focus.
- The Solid Text Rule. Body text, composer input, and button labels never sit on a translucent or blurred surface without an opaque backing that meets contrast.
- The Fixed-Figure Rule. Dates, citation numbers, and review windows use tabular figures so an updating row never reflows.
- The One-Hand Rule. Primary actions — composer, send, stop, citation open, memory confirm — sit within thumb reach on phones.
- The Crisp Rim Rule. Every glass surface carries a 1px rim or border so structure survives without blur, high contrast, or motion.
Don't:
- Don't put body text, composer input, or controls on unbacked blur.
- Don't scatter aqua, amber, and violet as decoration or use them for body text.
- Don't let glass, shimmer, or caustic motion obscure state, delay reading, or run when reduced motion is set.
- Don't render conflicts by colour alone; add a visible mark and text.
- Don't turn the working chat shell into a decorative glass object; the world serves the task.
- Don't add gradient fills to panels, buttons, user bubbles, composer, or the brand mark.
- Don't put content or controls in a two-row gradient header. The top bar is one row of glass chrome.
Do:
- Do keep controls standard and familiar: buttons, tabs, inputs, selects, and navigation read as web/PWA controls.
- Do keep Bottle Green as the shell and Stone as the working ground in the light theme.
- Do keep the desktop side rail full height with the brand at the top, navigation below, and the carafe anchored at the bottom. The glass top bar sits in the main column.
- Do let the desktop side rail collapse to a 76px icon rail. Remember the choice in local storage. Keep 44px targets, labels for assistive technology, and the carafe as a small bottom anchor.
- Do pair every colour signal with a text label or icon: source kind, review due, conflict, Forget.
- Do provide solid fallbacks for reduced transparency and a dark counterpart that preserves contrast.
- Do draw provenance as caustic ribbons tied to numbered inline citation beads, with one active trace at a time.
Full: .impeccable/design-full.md (read a section when you need its detail)
