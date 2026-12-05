# Design notes: Haldane Auto Care

How the site was designed, and the rules the build follows. Haldane Auto Care is a fictional business. Everything
here was designed and approved in Figma before any code was written.

## Concept

**The shop that shows its work, like an engineer's drawing: clear diagnosis, fair numbers, no surprises.**

- **Feel:** precise, honest, capable. *Not* greasy cliché, flashy or cold-corporate.
- **Why the booking picker is in the hero:** research on auto-repair sites kept pointing the same way: earn trust
  fast, offer one clear action, and put appointment booking up front.

## Direction "Blueprint Clean"

### Color

| Role | Hex | Use |
|---|---|---|
| Page | `#F4F7FA` | background |
| Ink | `#0E1B2C` | body text |
| Navy (primary) | `#12294A` | hero ground, process rail |
| Orange (accent) | `#E07A1F` | button fills, annotations on navy |
| Small accent text | `#A8500A` | accent text on light backgrounds |
| Steel | `#8FA3BA` | secondary text on navy only |
| Deep ink | `#0A1424` | footer |

Every pair was computed against WCAG before use: ink on page 16.1:1, white on navy 14.6:1, muted on page 6.5:1, steel
on navy 5.6:1, ink on an orange button 5.75:1.

**Rules**

- Orange is never text on the light page (2.8:1), and white text on orange fails too (3.0:1). Orange buttons get ink
  text, and small accent text on light backgrounds uses `#A8500A`.
- The blueprint grid lines on navy are decorative only.

### Type

- **Manrope** (ExtraBold display, Regular/Medium body) and **IBM Plex Mono** for labels, data and drawing-style
  annotations.
- **Scale:** 12 (mono labels), 14, 16, 18, 24, 32, 48, 64. Body text is 16 px and up, with 60–75 characters per line.

### Shape and layout

- **Shape:** a 2 px radius everywhere (sharp, drafted), and 1 px hairline borders instead of shadows.
- **Layout:**
  - a dark navy blueprint hero, with the booking picker as an overlapping "work order" card
  - a hairline cell grid for services (table-like, not three equal cards)
  - a numbered horizontal process rail with dimension lines
  - monospace annotation labels
  - a footer styled as a drawing's title block
- **Deliberately different from the other portfolio sites:** no photo hero and no floating pill nav.

### The memorable thing

The appointment picker is styled as a **work order** (concern, day, time) sitting inside the blueprint hero. The nav
has a live status line, such as "OPEN NOW, CLOSES 5:30 PM".

## Motion signature: blueprint draw-in

Plays once on load, in about 1.6 seconds:

| Time | What happens |
|---|---|
| 0.0 s | The grid fades in. |
| 0.4 s | The eyebrow and headline rise 12 px and fade in. |
| 0.9 s | The car schematic wipes in from left to right (`clip-path`), and the dimension labels appear. |
| 1.4 s | The work-order card rises in, and the sample figures count up. |

**Rules**

- **Only opacity, transform and clip-path animate.**
- **The headline is never hidden for more than 0.4 s.**
- **Counting numbers use fixed-width tabular figures** with the final values already in the HTML, so layout shift
  stays 0.
- **With JavaScript off or reduced motion,** everything is fully drawn immediately.

Supporting motion: the process rail fills as it scrolls into view, and service cells show an orange corner mark on
hover or focus.

## Modules

- **Appointment request:** a request for a time, not live booking. The shop confirms by phone.
  1. What the car needs.
  2. A day from the next two weeks of weekdays (some days are shown as Full).
  3. One of six time slots (taken ones are struck through).
  4. Your details, then send.

  Designed states: picker errors, slot no longer available, loading the schedule, validation errors, submitting,
  server error (with a phone fallback), and success with a work order number.
- **Searchable FAQ:** the matching runs entirely in the browser, and queries are never sent, stored or logged. There's
  a no-match state with call and booking fallbacks. With JavaScript off, the FAQ is a plain list.
- **Demo email preview:** after a request, the page shows the owner notification and the customer confirmation.

## Imagery

- **Mostly original linework:** the hero car schematic, the shop floor plan and the service-area drawing are all drawn
  for this site and labeled "SAMPLE DRAWING, NOT TO SCALE".
- **Service icons:** AI-generated line icons (Figma AI), rebuilt as inline SVG that inherits the text color.
- **One photo:** an AI-generated stand-in of an empty service bay in a navy duotone, captioned as an AI stand-in that
  isn't the shop. No people, logos or text in any image.

## Honesty rules (it's a demo)

- **The business is fictional.** The footer says so on every page, and forms carry a demo banner.
- **Numbers and reviews:** stats and wait times are labeled sample figures, and the reviews are labeled samples with
  no names or stars. A build check fails if any review isn't marked as a sample.
- **What's left out:** no invented awards, certifications or years in business.

## Accessibility, performance and hardening

- **Accessibility:** a skip link, visible focus that never lands under the sticky call bar, keyboard-operable picker
  radios with accessible names, live regions for errors and status, and contrast measured on rendered pixels.
- **Hardening:**
  - security headers and a Content Security Policy built from hashes of the inline scripts and styles, with no
    `unsafe-inline`
  - JSON-LD structured data
  - a custom 404 page
- **Lighthouse,** measured locally on mobile and desktop, scored 100 for performance, accessibility and best
  practices. SEO is lower only because of the intentional `noindex`.

## Process and quality gates

Each design was scored on a 10-item checklist (0–2 per item, and any zero fails):

- **Gate 1, direction card:** 9/10.
- **Gate 2:** 17/20 on the Figma frames and 19/20 on the built site.
