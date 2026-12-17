/** A documentation destination shown in the docs sidebar. External links open in a new tab. */
interface DocumentationLink {
  description: string;
  external?: boolean;
  href: string;
  icon: string;
  label: string;
}

export interface DocumentationGroup {
  links: readonly DocumentationLink[];
  title: string;
}

const repository = "https://github.com/santi020k/auth";

/** The docs sidebar, in reading order. The first two groups are the site's own guides. */
export const documentation: readonly DocumentationGroup[] = [
  {
    links: [
      {
        description: "Install, configure, and verify",
        href: "/quickstart",
        icon: "rocket",
        label: "Cloudflare quickstart",
      },
    ],
    title: "Get started",
  },
  {
    links: [
      { description: "Eight packages, one boundary", href: "/packages", icon: "package", label: "Package guide" },
      { description: "Approved member sets", href: "/multi-user", icon: "users", label: "Multi-user access" },
    ],
    title: "Guides",
  },
  {
    links: [
      {
        description: "Per-application requirements",
        external: true,
        href: `${repository}/blob/main/docs/consumer-integration.md`,
        icon: "list-checks",
        label: "Rollout checklist",
      },
      {
        description: "Consumer actions per release",
        external: true,
        href: `${repository}/blob/main/docs/upgrading.md`,
        icon: "git-branch",
        label: "Upgrade guide",
      },
      {
        description: "Versions and private reports",
        external: true,
        href: `${repository}/blob/main/SECURITY.md`,
        icon: "shield-check",
        label: "Security policy",
      },
      {
        description: "Every published version",
        external: true,
        href: `${repository}/releases`,
        icon: "newspaper",
        label: "Release notes",
      },
    ],
    title: "Reference",
  },
];

const toGuides = ({ links, title }: DocumentationGroup) =>
  links.filter(({ external }) => !external).map((link) => ({ ...link, group: title }));

const guides = documentation.flatMap(toGuides);

/** Whether a path, without a trailing slash, is one of the site's documentation guides. */
export const isDocumentationPath = (pathname: string) => guides.some(({ href }) => href === pathname);

/** The guide at a path, with the sidebar group it belongs to. */
export const findGuide = (pathname: string) => guides.find(({ href }) => href === pathname);
