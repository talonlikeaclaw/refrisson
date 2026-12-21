---
version: 1
slug: "src-pages-chatpage-tsx"
primary_target: "src/pages/ChatPage.tsx"
related_targets: []
---

# Chat surface

- **Scope:** `/` — the conversation screen for Refrisson's first vertical slice.
- **Visitor mode:** Operate.
- **Audience:** A household member using the private, self-hosted assistant on a phone or desktop.
- **Job and task:** Ask a question, read the streaming answer, inspect the sources it used, and handle a pending memory proposal. The primary action is writing and sending a message; the secondary action is opening a citation to verify its source.
- **Proof and content:** A live answer with inline numbered citations, a Memory source with review metadata, a Web source with quote and link, and a pending memory proposal with Confirm, Edit, and Forget.
- **Constraints:** Standard web/PWA controls and navigation; mobile-first; private account data; incognito leaves no traces; no shared spaces in V1; accessibility floor from PRODUCT.md (44pt targets, 16px inputs, keyboard and screen-reader support, light/dark, reduced motion, reduced transparency).
- **Chosen direction and memorable moment:** Sunlit Carafe, Refracted — Bottle Green shell over warm Stone with one soft warm sunlight wash and Bottle Green depth, real liquid-glass controls, frosted panels, provenance ribbons, and a glass composer. The memorable moment: tapping a citation brightens its ribbon and opens the source row, while glass controls refract the light around the thread.
- **Resolved decisions:** Work Sans Variable and JetBrains Mono Variable; 24px panels, 16px controls, 28px composer, pill send; 44px minimum control targets; GlassButton for primary send/stop, quiet actions as matching CSS glass pills, GlassButtonGroup chat/tool controls; provenance uses an SVG caustic ribbon overlay with one active trace.

## Direction contract

THESIS: A clear working chat surface where a streaming household answer shows its provenance as caustic ribbons from citation beads to source rows, refusing the generic white card-stack assistant layout.

OWN-WORLD: Bottle Green (#0F3A2C) shell on warm Stone (#ECE5D6) ground with a soft warm sunlight wash and Bottle Green depth; Ink (#10201B) body text; Aqua (#4FB3BF), Sun Amber (#E0A83A), and Violet (#7C6BB0) reserved for source ribbons and state, never ambient decoration. Frosted glass panels with 1px rims, inset highlights, and soft depth; real WebGL liquid-glass buttons, tabs, toolbars, inputs, and cards. Tabular mono metadata; solid fallback remains opaque.

STORY: The household member reads the answer, sees which memory and web source produced it, opens one source to verify it, and confirms or dismisses a pending memory without leaving the conversation.

FIRST VIEWPORT: 390×844 phone. The thread scrolls beneath the floating glass top capsule and History/New chat controls, fading softly at the top margin and above the composer. One-row floating glass top capsule with the R mark, divider, conversation title "Kitchen & garden", and private control; the current model chip sits in the composer status row at the bottom. Flat Stone ground. Scrolling thread: flat Bottle Green user bubble right; assistant reply in Ink with numbered citation beads [1] [2]. Directly beneath, the flat provenance shelf: two caustic ribbons (Aqua Memory: "Fence paint — sage green", Reviewed 12 Nov; Sun Amber Web: "Met Office — Saturday forecast") flowing into source rows; the Web row is expanded with quote and link. Below that, a pending memory jar-label card with Confirm, Edit, and isolated Forget. Flat composer with Search toggle and Bottle Green send button; matching glass bottom dock for Chat, Memory, Notes, Settings. Primary action at the composer; signature move at the proven…

FORM: The Sunlit Carafe — pick, top-ranked grounded direction (position 1 of the ordered list); seed:ebd37edbd27d4b9c

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
