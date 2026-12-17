# Auth by santi020k documentation design

The documentation site uses Lumen 6 components and the Auth palette of cream, deep teal, and coral. Two opposing
arcs surround a coral dot. The space between the arcs echoes the separation of each application's identity data.
The open crossbar of the A and the curved arm of the t repeat the shape of the arcs.

## Shared shell

`apps/website/src/layouts/BaseLayout.astro` owns metadata, the Lumen stylesheet and runtime, the skip link, reading
progress, navigation, footer, and Lumen `BackToTop`. Pages pass `bleed` and place their own Lumen `Container`s; without
it the layout wraps the page in one. `SiteHeader.astro` wraps Lumen `SiteHeader`. `styles/site.css` holds the shell,
page band, docs shell, and page layouts; `styles/global.css` holds the tokens, the overview diagram, the blog cover,
and the footer.

- Align the header, page bands, sections, and footer to an 80rem grid with Lumen's container gutters.
- The sticky header uses Lumen `SiteHeader` with a translucent canvas. Scrolling adds Lumen's rule and shadow. The
  header and footer use the same wordmark. The footer carries the author credit.
- The footer always uses Auth's dark palette and sits one step deeper than the page in the dark theme. It pairs the
  tagline, a copyable install command and release version derived from the package manifest with link columns.
  The Documentation and Reference columns come from `lib/navigation.ts`, so they match the docs sidebar. The arcs
  and dot repeat as a faint outline in the corner; they are decorative and hidden from assistive technology.
- The standalone icon uses cream arcs and a coral dot on a deep teal tile. At 16px, each arc is three pixels
  thick and the dot is four pixels across.
- The header links are Docs and Blog, then the theme toggle and a Source link. Header links go to whole pages,
  never section anchors: Docs is current on every guide in `lib/navigation.ts`, and Blog on the index and each
  article. Section anchors such as the security model live in the footer. Below 40rem Lumen collapses links and
  actions into a native popover sheet (`collapse="sheet"`): it opens and closes without JavaScript, and Escape,
  backdrop dismissal, and focus return come from the popover.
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
- Every guide, the blog, and each article open with `PageHero`: a Lumen `Breadcrumb`, a `PageHeader` at the large
  title size, meta badges, actions, and an aside (a summary `Card` of `Descriptions`, or the blog cover) on a dot-grid
  band.
- `DocsLayout` follows Lumen's docs-shell recipe. The sidebar is a Lumen `Sidebar` of `SidebarItem`s built from
  `lib/navigation.ts`; from 48rem it is sticky beside the article, and below that the page band's Browse docs
  `SidebarTrigger` opens it as a native popover sheet. The outline is Lumen `Anchor` with a 128px activation offset and
  a page source link: a card above the article until 80rem, then a sticky column on the inline end.
- `DocsSection` gives each section a monospace `Eyebrow` kicker and a Lumen `HeadingAnchor`. The heading id is the
  outline target and permalink. Guides use Lumen blocks: `Callout`, `Table layout="records"`, `FeatureGrid` cards,
  `Descriptions`, a hairline `Accordion` for troubleshooting, a rail of `Steps` for checklists, and `ResourceGrid` for
  external references. Each page ends with Lumen `PageNav` to the previous and next guide.
- The overview is a Lumen `Hero` (split) over a dot `Backdrop`, with the isolation diagram in its aside and the
  consumer boundaries in a `Card` beneath. Sections use `SectionHeader`, `FeatureGrid`, and `Card`.
- The blog index features the latest article in an interactive `Card` whose whole surface follows its link. Its cover
  is the brand mark on Auth’s dark palette, with the arcs drawn apart. Earlier articles follow as numbered rows, then
  `GuideGrid` cards. `BlogPostLayout` follows Lumen's article-reading recipe: the page band with byline and cover, a
  sticky chapter rail from 64rem, the article in editorial `Prose`, an author card, Lumen `ShareLinks`, `PageNav`, and
  related guides. Add new posts to `blogPosts` in `seo.ts`, newest first, with a category and reading time.
- The 404 page is a Lumen `ErrorState` in page layout.
- Actions use Lumen `ButtonLink`: the primary variant for the main action and `outline` for the rest.
- Keep version badges and installation examples derived from package manifests. Describe release maturity and
  consumer verification separately. Documentation never claims that package checks prove a product's real-origin
  passkeys, email delivery, or recovery policy.

## Motion and accessibility

Native cross-document view transitions progressively enhance route navigation where supported. Other browsers
retain normal document navigation. Keep the navigation opt-in inline at the beginning of the document head so the
browser sees the incoming page's participation before the external stylesheet loads. Animation and reduced-motion
rules remain in the shared stylesheet. There is no client router or dependency added for animation. Reading content is never
hidden behind a reveal animation. Lumen `ScrollProgress` exposes reading position without announcing every scroll movement.

Reduced-motion mode removes decorative animation and smooth scrolling. Keep focus outlines visible, interactive
targets at least 44px, one `h1` per page, and keyboard access to tabs, copy controls, navigation, and scrollable tables.
The site continues to serve readable content and ordinary links without JavaScript; the header menu and docs sidebar
sheets are native popovers, so they open without it.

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
