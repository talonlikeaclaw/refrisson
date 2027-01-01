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
components:
  button-primary:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.shell-ink}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "48px"
  button-default:
    backgroundColor: "rgba(255, 253, 248, 0.74)"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "44px"
  button-danger:
    backgroundColor: "rgba(179, 38, 30, 0.09)"
    textColor: "{colors.danger}"
    rounded: "{rounded.pill}"
    padding: "0 16px"
    height: "44px"
  panel:
    backgroundColor: "rgba(255, 253, 248, 0.72)"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "20px"
  composer-input:
    backgroundColor: "rgba(247, 243, 233, 0.76)"
    textColor: "{colors.ink}"
    rounded: "20px"
    padding: "12px"
    height: "48px"
  composer-shell:
    backgroundColor: "rgba(255, 253, 248, 0.78)"
    textColor: "{colors.ink}"
    rounded: "{rounded.composer}"
    padding: "8px 10px 10px"
  chip-toggle:
    backgroundColor: "rgba(255, 253, 248, 0.54)"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "44px"
  source-row:
    backgroundColor: "rgba(255, 253, 248, 0.64)"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
---

# Design System: Refrisson

<!-- impeccable:design-map -->
Name: Refrisson
Colors: primary: shell #0F3A2C; interaction: aqua #4FB3BF; secondary: amber #E0A83A; tertiary: violet #7C6BB0; surface: surface #FFFDF8; neutral: ground #ECE5D6; accent: ink #10201B
Fonts: Work Sans Variable (headline, body); JetBrains Mono Variable (label)
Spacing: space-1 4px, space-2 8px, space-3 12px, space-4 16px, space-5 24px, space-6 32px
Radius: control 16px, panel 24px, composer 28px, send 999px, chrome 24px, pill 999px
North Star: "The Sunlit Carafe, Refracted"
Rules:
- The Sunlit Ground Rule. The working ground stays a warm Stone field with one soft warm sunlight wash from the upper right and Bottle Green depth at the lower left. Signal colours (aqua, amber, violet) never become ambient decoration. Glass surfaces blur and tint that light; reading surfaces keep enough opaque paper tint for strong contrast.
- The Floating Glass Rule. Panels, cards, the composer, auth card, history sheet, and toolbars are frosted glass with a 1px specular rim, inset highlight, and layered soft shadow. Long prose stays on tinted panel backing, never on raw blur.
- The Liquid Control Rule. Vendored Liquid Glass UI controls handle high-value interactions: primary LiquidButton/LiquidActionButton, GlassTabs, GlassButtonGroup, GlassInput, LiquidSwitch, and LiquidCard. Secondary and quiet actions use matching CSS glass pills so light tints stay calm instead of glossy. Never edit files under components/liquid-glass; pass props, className, and tokens.
- The Solid Fallback Rule. Solid surfaces and prefers-reduced-transparency replace WebGL glass and blur with opaque, bordered controls and panels. Reduced motion stills glass motion. Without WebGL2 the library CSS fallback remains.
- The Signal-Only Colour Rule. Aqua, amber, and violet appear only where they carry meaning: a source kind, active state, review status, conflict, or focus.
- The Fixed-Figure Rule. Dates, citation numbers, and review windows use tabular figures so an updating row never reflows.
- The One-Hand Rule. Primary actions — composer, send, stop, citation open, memory confirm — sit within thumb reach on phones.
- The Crisp Rim Rule. Every glass surface carries a 1px rim or border so structure survives without blur, high contrast, or motion.
- The Squircle Corner Rule. Rounded rectangles use Apple-like continuous corners (`corner-shape: superellipse(1.585)`, superellipse exponent 3, gauge 0.794; Apple's flat-sided icon shape measures gauge 0.809) where supported, falling back to circular arcs in older browsers. Capsules and circular controls stay round, matching Apple's controls.
Don't:
- Don't put long body prose, textareas, or dense form rows on unbacked blur; use tinted glass panel backing.
- Don't edit vendored `components/liquid-glass/` files. Update the API CSP style hashes whenever the vendored source changes.
- Don't nest clear glass inputs or buttons on a WebGL GlassCard; use tinted material so the field or button has its own readable fill.
- Don't scatter aqua, amber, and violet as decoration or use them for body text.
- Don't let glass, shimmer, or caustic motion obscure state, delay reading, or run when reduced motion is set.
- Don't render conflicts by colour alone; add a visible mark and text.
- Don't put content or controls in a two-row gradient header. The top bar is one row of glass chrome.
Do:
- Do keep controls accessible and familiar; preserve labels, roles, keyboard focus, and 44px targets while using the glass material.
- Do keep Bottle Green as the shell and warm Stone as the working ground in light mode, with a deep green-black counterpart in dark mode.
- Do render quiet and secondary actions as CSS glass pills; keep the WebGL glass lens for primary buttons, tabs, toolbars, inputs, switches, and cards.
- Do use `LiquidControls` wrappers so solid surfaces can swap to opaque fallbacks without changing component logic.
- Do keep the desktop side rail full height with the brand at the top, navigation below, and the carafe anchored at the bottom. The glass top bar sits in the main column.
- Do slide a translucent glass lens for the active mobile bottom-dock link; let it swell slightly while travelling, and snap it without motion when reduced motion is set.
- Do let the Chat thread scroll beneath the floating top bar and History/New chat glass controls, fading softly at the top margin and above the composer instead of clipping at a hard horizontal line.
- Do let the desktop side rail collapse to its icon rail. Remember the choice in local storage. Keep 44px targets, labels for assistive technology, and the carafe as a small bottom anchor.
- Do pair every colour signal with a text label or icon: source kind, review due, conflict, Forget.
- Do draw provenance as caustic ribbons tied to numbered inline citation beads, with one active trace at a time.
Full: .impeccable/design-full.md (read a section when you need its detail)
