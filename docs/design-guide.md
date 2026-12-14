# Auth by santi020k documentation design

The documentation site uses Lumen 6 components and the Auth palette of cream, deep teal, and coral. Two opposing
arcs surround a coral dot. The space between the arcs echoes the separation of each application's identity data.
The open crossbar of the A and the curved arm of the t repeat the shape of the arcs.

## Shared shell

`apps/website/src/layouts/BaseLayout.astro` owns metadata, the Lumen stylesheet and runtime, the skip link, reading
progress, navigation, and footer. `SiteHeader.astro` owns the responsive navigation composition.

- Align the header, opening surface, sections, and footer to a 76rem grid with responsive gutters.
- The header sits at the top of the viewport with a bottom rule. Scrolling adds a subtle shadow. The header and
  footer use the same wordmark. The footer carries the author credit.
- The standalone icon uses cream arcs and a coral dot on a deep teal tile. At 16px, each arc is three pixels
  thick and the dot is four pixels across.
- Desktop navigation marks the current route with `aria-current="page"` and a coral underline. Desktop navigation starts at 60rem; the sheet closes when entering that breakpoint.
- Mobile navigation uses Lumen `Sheet`, `NavigationMenu`, `Button`, and public trigger/close attributes. Native dialog
  behavior owns the focus boundary, Escape, backdrop dismissal, and focus return. The sheet scrolls on short screens.
- External HTTP links open in a new tab with `noopener noreferrer`. Internal and section links keep native navigation.
- Auth supplies light and dark values for Lumen’s semantic color tokens. Lumen `ThemeToggle` stores the choice under `auth-theme`;
  the initial page uses that choice or the system preference before rendering.

## Content and typography

Use Lumen Inter for titles, body copy, and interface controls. Use the monospace stack for code and
compact technical labels. Titles use tight tracking and readable line height; body text stays in `ink-soft`. Never truncate a title.

- The overview places its headline beside a dark isolation diagram framed by a fine grid.
  Detailed consumer responsibilities sit beneath the hero, followed by installation and Worker examples.
- Security controls use a compact card grid. Package responsibilities use open rows with fine rules.
- The diagram and integration examples use Auth’s dark palette in either site theme. These keep code examples readable
  in both themes; examples continue to use Lumen `CodeTabs` for copy and keyboard behavior.
- Reading pages use Lumen `Anchor` with a 128px activation offset and a sticky table of contents on desktop. One inset surface contains navigation and article; overflow is constrained to
  code and tables so the table of contents remains sticky.
- Use `ButtonLink` with `variant="unstyled"` and the consumer-owned `action-primary` or `action-secondary` class for
  actions. Primary actions use the Lumen solid brand token and secondary actions use the page surface.
- Keep version badges and installation examples derived from package manifests. Describe release maturity and
  consumer verification separately. Documentation never claims that package checks prove a product's real-origin
  passkeys, email delivery, or recovery policy.

## Motion and accessibility

Native cross-document view transitions progressively enhance route navigation where supported. Other browsers
retain normal document navigation. Keep the navigation opt-in inline at the beginning of the document head so the
browser sees the incoming page's participation before the external stylesheet loads. Animation and reduced-motion
rules remain in the shared stylesheet. There is no client router or dependency added for animation. Lumen `ScrollReveal`
adds short fades to selected section headings; reading content is never hidden behind a
long stagger. Lumen `ScrollProgress` exposes reading position without announcing every scroll movement.

Reduced-motion mode removes decorative animation and smooth scrolling. Keep focus outlines visible, interactive
targets at least 44px, one `h1` per page, and keyboard access to tabs, copy controls, navigation, and scrollable tables.
The site continues to serve readable content and ordinary links without JavaScript; mobile links have a native
fallback.

## Route and verification scope

The documentation serves `/`, `/quickstart`, `/packages`, `/multi-user`, `/blog`, each blog post, and the intentional
404 page. Review each page in light and dark themes at desktop and mobile widths. Cover 320px overflow, short-screen
mobile navigation, Escape and focus restoration, persisted theme choice, code-tab keyboard behavior, external-link protection, native
navigation, reduced motion, and automated accessibility checks. Keep screenshots as temporary verification evidence.

`pnpm check` remains the repository completion gate. A docs build and browser checks establish documentation behavior;
they do not establish deployment, package publication, or consumer authentication readiness.

## Icon source

`apps/website/public/favicon.svg` is the source for the standalone symbol. The browser icon and Open Graph badge use
the rounded tile. The website build runs `generate:icons` to derive the monochrome Safari pinned-tab mask and
`maskable-icon.svg`. The maskable version extends the teal background to all four corners and adds four units
of padding on each side to keep the symbol inside the central 80% circle.

`apps/website/src/assets/wordmark.svg` is the source for the full wordmark. The playground and README artwork
use the same geometry. The website adjusts the ink and dot colors to match the active theme. The README banners
repeat the outlines of the arcs at larger scales.
