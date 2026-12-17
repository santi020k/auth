import {
  articleSchema,
  collectionSchema,
  composeJsonLd,
  defineSchema,
  webPageSchema,
  webSiteSchema,
} from "@santi020k/og/schema";
import { defineSite } from "@santi020k/og/site";

export const siteName = "Auth by santi020k";
const siteDescription =
  "Email-code and passkey authentication policy for isolated Hono applications running on Cloudflare Workers and D1.";
const multiUserDescription =
  "Authenticate multiple consumer-approved accounts without sharing identities, roles, sessions, or databases between applications.";
const quickstartDescription = "Install and verify email-code and passkey sign-in for a Hono Worker with Cloudflare D1.";
const packagesDescription =
  "Choose and operate authentication packages for browser, server, machine, migration, recovery, email, and testing boundaries.";

export const authSite = defineSite({
  defaults: {
    authors: ["Santiago Molina"],
    keywords: ["authentication", "Cloudflare Workers", "D1", "email code", "passkeys", "WebAuthn"],
    locale: "en_US",
    robots: {
      follow: true,
      index: true,
      maxImagePreview: "large",
      maxSnippet: -1,
      maxVideoPreview: -1,
    },
    twitter: { card: "summary_large_image" },
    type: "website",
  },
  locale: "en_US",
  publicImagePath: "/og",
  siteName,
  siteUrl: "https://auth.santi020k.com",
  titleTemplate: `%s · ${siteName}`,
});

export const homePage = authSite.page({
  description: siteDescription,
  image: {
    alt: `${siteName} — reusable authentication policy with isolated identity state`,
    height: 630,
    output: "home.webp",
    width: 1200,
  },
  pathname: "/",
  schemaTypes: ["WebSite", "SoftwareSourceCode"],
  title: "Reusable authentication policy",
});

export const notFoundPage = authSite.page({
  description: "The requested auth documentation page could not be found.",
  pathname: "/404.html",
  robots: { follow: false, index: false },
  title: "Page not found",
});

export const multiUserPage = authSite.page({
  description: multiUserDescription,
  image: {
    alt: `${siteName} — reusable authentication policy with isolated identity state`,
    height: 630,
    output: "multi-user.webp",
    width: 1200,
  },
  pathname: "/multi-user",
  schemaTypes: ["WebPage"],
  title: "Multi-user authentication",
});

export const packagesPage = authSite.page({
  description: packagesDescription,
  image: {
    alt: `${siteName} — reusable authentication package responsibilities`,
    height: 630,
    output: "packages.webp",
    width: 1200,
  },
  pathname: "/packages",
  schemaTypes: ["WebPage"],
  title: "Package guide",
});

export const quickstartPage = authSite.page({
  description: quickstartDescription,
  image: {
    alt: `${siteName} — Cloudflare authentication quickstart`,
    height: 630,
    output: "quickstart.webp",
    width: 1200,
  },
  pathname: "/quickstart",
  schemaTypes: ["WebPage"],
  title: "Cloudflare quickstart",
});

export const blogPage = authSite.page({
  description: "Notes on building reusable sign-in for applications that own their identity data.",
  image: {
    alt: "Auth blog — two applications with separate identity databases",
    height: 630,
    output: "blog.webp",
    width: 1200,
  },
  pathname: "/blog",
  schemaTypes: ["CollectionPage"],
  title: "Blog",
});

export const sharedAuthPost = {
  category: "Architecture",
  dateLabel: "December 12, 2026",
  datePublished: "2026-12-12",
  page: authSite.page({
    description: "How Auth shares email-code and passkey sign-in while each app owns its accounts and sessions.",
    image: {
      alt: "Separate identity databases behind a shared authentication implementation",
      height: 630,
      output: "shared-auth-separate-identities.webp",
      width: 1200,
    },
    pathname: "/blog/shared-auth-separate-identities",
    schemaTypes: ["BlogPosting"],
    title: "Shared auth, separate identities",
    type: "article",
  }),
  readingTime: "2 min read",
};

export type BlogPost = typeof sharedAuthPost;

/** Newest first. The first entry is featured on the blog index. */
export const blogPosts: readonly BlogPost[] = [sharedAuthPost];

export const blogAuthor = { initials: "SM", name: "Santiago Molina", url: "https://santi020k.com" } as const;

export const blogStructuredData = composeJsonLd(
  collectionSchema({
    description: blogPage.description,
    inLanguage: "en",
    items: blogPosts.map(({ page }) => ({
      name: page.title,
      url: new URL(page.pathname, authSite.options.siteUrl),
    })),
    name: blogPage.title,
    url: new URL(blogPage.pathname, authSite.options.siteUrl),
  }),
);

const author = defineSchema({
  "@id": "https://santi020k.com/#person",
  "@type": "Person",
  name: "Santiago Molina",
  url: "https://santi020k.com",
});

export const sharedAuthStructuredData = composeJsonLd(
  articleSchema({
    author,
    datePublished: sharedAuthPost.datePublished,
    description: sharedAuthPost.page.description,
    headline: sharedAuthPost.page.title,
    image: new URL("/og/shared-auth-separate-identities.webp", authSite.options.siteUrl),
    inLanguage: "en",
    name: sharedAuthPost.page.title,
    type: "BlogPosting",
    url: new URL(sharedAuthPost.page.pathname, authSite.options.siteUrl),
  }),
);

export const multiUserStructuredData = composeJsonLd(
  webPageSchema({
    description: multiUserDescription,
    id: "https://auth.santi020k.com/multi-user#webpage",
    inLanguage: "en",
    isPartOf: defineSchema({
      "@id": "https://auth.santi020k.com/#website",
      "@type": "WebSite",
      name: siteName,
      url: "https://auth.santi020k.com",
    }),
    name: "Multi-user authentication",
    url: "https://auth.santi020k.com/multi-user",
  }),
  author,
);

export const packagesStructuredData = composeJsonLd(
  webPageSchema({
    description: packagesDescription,
    id: "https://auth.santi020k.com/packages#webpage",
    inLanguage: "en",
    isPartOf: defineSchema({
      "@id": "https://auth.santi020k.com/#website",
      "@type": "WebSite",
      name: siteName,
      url: "https://auth.santi020k.com",
    }),
    name: "Package guide",
    url: "https://auth.santi020k.com/packages",
  }),
  author,
);

export const quickstartStructuredData = composeJsonLd(
  webPageSchema({
    description: quickstartDescription,
    id: "https://auth.santi020k.com/quickstart#webpage",
    inLanguage: "en",
    name: "Cloudflare quickstart",
    url: "https://auth.santi020k.com/quickstart",
  }),
  author,
);

export const homeStructuredData = composeJsonLd(
  webSiteSchema({
    description: siteDescription,
    id: "https://auth.santi020k.com/#website",
    inLanguage: "en",
    name: siteName,
    publisher: author,
    url: "https://auth.santi020k.com",
  }),
  defineSchema({
    "@id": "https://auth.santi020k.com/#software",
    "@type": "SoftwareSourceCode",
    author,
    codeRepository: "https://github.com/santi020k/auth",
    description: siteDescription,
    image: "https://auth.santi020k.com/og/home.webp",
    license: "https://github.com/santi020k/auth/blob/main/LICENSE",
    name: "@santi020k/auth-cloudflare",
    programmingLanguage: "TypeScript",
    runtimePlatform: "Cloudflare Workers",
    sameAs: ["https://github.com/santi020k/auth", "https://www.npmjs.com/package/@santi020k/auth-cloudflare"],
    url: "https://auth.santi020k.com",
  }),
);
