# Auth documentation design

Auth keeps its own forest, cream, and copper identity. The documentation follows the sculpted composition of
Santiago's website and theme projects: calm reading surfaces, a consistent navigation dock, clear type, and open numbered
rows. It does not import their purple palette or their personal content.

## Shared shell

`apps/website/src/layouts/BaseLayout.astro` owns metadata, the Lumen stylesheet and runtime, the skip link, reading
progress, navigation, and footer. `SiteHeader.astro` owns the responsive navigation composition.

- Align the header, opening surface, sections, and footer to a 72rem grid with responsive gutters.
- The header is a compact opaque dock from the first render. Scrolling adds a subtle shadow without changing its shape.
- Keep the Auth monogram and name. Its cream ring and upright form a lowercase letter around a protected copper core. Use copper for small emphasis and forest for identity and interaction.
- Desktop navigation marks the current route with `aria-current="page"` and a forest-tinted active surface. Desktop navigation starts at 60rem; the sheet closes when entering that breakpoint.
- Mobile navigation uses Lumen `Sheet`, `NavigationMenu`, `Button`, and public trigger/close attributes. Native dialog
  behavior owns the focus boundary, Escape, backdrop dismissal, and focus return. The sheet scrolls on short screens.
- External HTTP links open in a new tab with `noopener noreferrer`. Internal and section links keep native navigation.
- Light and dark colors map to the same Lumen semantic roles. Lumen `ThemeToggle` stores the choice under `auth-theme`;
  the initial page uses that choice or the system preference before rendering.

## Content and typography

Use the existing system sans-serif stack and a monospace stack for code and compact technical labels. Titles use
500 weight, tight tracking, and readable line height; body text stays in `ink-soft`. Never truncate a title.

- The overview uses an open editorial headline beside a dark forest diagram of shared policy and separate application state.
  Detailed consumer responsibilities sit in a ruled band beneath the hero.
- Security and package responsibilities use open rows with fine rules. Avoid decorative cards nested inside cards.
- The diagram and integration section share scoped dark forest tokens. These keep code examples readable
  in both themes; examples continue to use Lumen `CodeTabs` for copy and keyboard behavior.
- Reading pages use Lumen `Anchor` with a 128px activation offset and a sticky table of contents on desktop. One inset surface contains navigation and article; overflow is constrained to
  code and tables so the table of contents remains sticky.
- Use `ButtonLink` with `variant="unstyled"` and the consumer-owned `action-primary` or `action-secondary` class for
  sculpted actions. Primary actions have an arrow compartment; secondary actions stay visually quiet.
- Keep version badges and installation examples derived from package manifests. Describe release maturity and
  consumer verification separately. Documentation never claims that package checks prove a product's real-origin
  passkeys, email delivery, or recovery policy.

## Motion and accessibility

Native cross-document view transitions progressively enhance route navigation where supported. Other browsers
retain normal document navigation. Keep the navigation opt-in inline at the beginning of the document head so the
browser sees the incoming page's participation before the external stylesheet loads. Animation and reduced-motion
rules remain in the shared stylesheet. There is no client router or dependency added for animation. Lumen `ScrollReveal`
adds short fades to the overview diagram and selected section headings; reading content is never hidden behind a
long stagger. Lumen `ScrollProgress` exposes reading position without announcing every scroll movement.

Reduced-motion mode removes decorative animation and smooth scrolling. Keep focus outlines visible, interactive
targets at least 44px, one `h1` per page, and keyboard access to tabs, copy controls, navigation, and scrollable tables.
The site continues to serve readable content and ordinary links without JavaScript; mobile links have a native
fallback.

## Route and verification scope

The documentation has four route surfaces: `/`, `/packages`, `/multi-user`, and the intentional 404 page. Review all
four in light and dark themes and at desktop and mobile widths. Cover 320px overflow, short-screen mobile navigation,
Escape and focus restoration, persisted theme choice, code-tab keyboard behavior, external-link protection, native
navigation, reduced motion, and automated accessibility checks. Keep screenshots as temporary verification evidence.

`pnpm check` remains the repository completion gate. A docs build and browser checks establish documentation behavior;
they do not establish deployment, package publication, or consumer authentication readiness.

## Icon source

`apps/website/public/favicon.svg` is the single source for the Auth monogram. The navbar, mobile sheet, browser icon,
web manifest, README badge, and Open Graph brand logo all reuse it. Keep the mark as vector geometry with a fixed
forest tile, cream letter, and copper dot so it stays recognizable in both themes and at favicon sizes. Do not add
a separate copy under source assets. The website build runs `generate:icons` to derive the monochrome Safari
pinned-tab mask, then regenerates social cards. The foreground geometry fits the central 80% circle required
by the manifest’s maskable icon.
