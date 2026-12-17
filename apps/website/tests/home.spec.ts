import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import honoPackage from "../../../packages/auth-hono/package.json" with { type: "json" };
import routeManifest from "../public/og/manifest.json" with { type: "json" };
import { packageVersion } from "../src/lib/package-version";

test("presents the complete authentication boundary", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("Reusable authentication policy · Auth by santi020k");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Shared auth. Separate identities.");
  const wordmark = page.getByRole("img", { name: "Auth by santi020k", exact: true, includeHidden: true });
  await expect(wordmark).toHaveCount(1);
  await expect(page.getByRole("banner").getByRole("link", { name: "Auth by santi020k home" })).toBeVisible();
  const menuButton = page.getByRole("button", { name: "Open navigation" });
  if (await menuButton.isVisible()) {
    await expect(menuButton).toBeEnabled();
  } else {
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
  }
  await expect(page.getByText("Preparing for v1", { exact: true })).toBeVisible();
  await expect(page.getByText(`v${packageVersion}`, { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Available on npm as a 0.x release.", { exact: true })).toBeVisible();
  await expect(page.locator("#package-availability")).toContainText("rollout checks. npm package page");
  await expect(page.getByRole("link", { name: "npm package page" })).toHaveAttribute(
    "href",
    "https://www.npmjs.com/package/@santi020k/auth-cloudflare",
  );
  await expect(page.getByText("@santi020k/auth-cloudflare", { exact: true })).toBeVisible();
  await expect(page.getByText("No cross-application account system", { exact: true })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://auth.santi020k.com/");
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/favicon.svg");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/site.webmanifest");
  const homeImage = routeManifest.routes["/"].images.find(({ primary }) => primary);
  expect(homeImage).toBeDefined();
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    new URL(homeImage?.url ?? "", "https://auth.santi020k.com").href,
  );
  await expect(page.locator('meta[property="og:image:width"]')).toHaveAttribute("content", "1200");
  await expect(page.locator('meta[property="og:image:height"]')).toHaveAttribute("content", "630");
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
  const structuredData = await page.locator('script[type="application/ld+json"]').textContent();
  expect(structuredData).toContain("SoftwareSourceCode");

  for (const id of ["architecture", "security", "integrate", "readiness"]) {
    await expect(page.locator(`#${id}`)).toBeVisible();
  }
});

test("opens the first blog post from the site navigation", async ({ page }) => {
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await page
    .getByRole("banner")
    .getByRole("link", { name: "Blog", exact: true })
    .or(page.getByRole("dialog").getByRole("link", { name: "Blog", exact: true }))
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Blog");
  await page.getByRole("link", { name: "Read article: Shared auth, separate identities" }).click();
  await expect(page).toHaveURL(/\/blog\/shared-auth-separate-identities\/?$/u);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Shared auth, separate identities");
});

test("provides local playground setup from the overview", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Try the playground" }).click();
  await expect(page).toHaveURL(/\/quickstart#playground$/u);
  const playground = page.getByRole("region", { name: "Try the playground" });
  const commands = playground.getByRole("tabpanel", { name: "Start locally" });
  await expect(commands).toBeVisible();
  await expect(commands).toContainText("pnpm dev:playground");
  await expect(playground.getByRole("link", { name: "localhost:8793" })).toHaveAttribute(
    "href",
    "http://localhost:8793",
  );
  await expect(playground.getByRole("link", { name: "scenario guide and source examples" })).toBeVisible();
});

test("supports keyboard navigation in the package manager example", async ({ page }) => {
  await page.goto("/#integrate");
  const tablist = page.getByRole("tablist", { name: "Package installation commands" });
  const pnpmTab = tablist.getByRole("tab", { name: "pnpm" });
  const npmTab = tablist.getByRole("tab", { name: "npm", exact: true });

  await pnpmTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(npmTab).toBeFocused();
  await expect(npmTab).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByText(`npm install @santi020k/auth-cloudflare@${packageVersion}`, { exact: false }),
  ).toBeVisible();
  await page.reload();
  await expect(npmTab).toHaveAttribute("aria-selected", "true");
});

test("documents multi-user access without moving product authorization into the package", async ({ page }) => {
  await page.goto("/multi-user");

  await expect(page).toHaveTitle("Multi-user authentication · Auth by santi020k");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("More accounts, without a shared account system.");
  await expect(page.getByText("Available since v0.3.0", { exact: true })).toBeVisible();
  await expect(page.getByText("createMultiUserAuth", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Membership records, roles, invitations, and recovery", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Expand access without weakening isolation." })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "On this page" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Authentication mode comparison" })).toBeVisible();
  await expect(page.locator("#model")).toContainText("Use createMultiUserAuth");
  await expect(page.locator("#revocation")).toContainText("false, resolveSession");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://auth.santi020k.com/multi-user");
});

test("distinguishes core, opt-in and preview capabilities and links to support", async ({ page }) => {
  await page.goto("/packages#capabilities");
  const support = page.getByRole("region", { name: "Capabilities and support" });
  const table = support.getByRole("table", { name: "Capability status" });
  expect(await table.evaluate((element) => element.scrollWidth <= (element.parentElement?.clientWidth ?? 0))).toBe(
    true,
  );
  await expect(table.getByRole("row", { name: /Owner and team sign-in/u })).toContainText("Core");
  await expect(table.getByRole("row", { name: /Unattended jobs/u })).toContainText("Core");
  await expect(table.getByRole("row", { name: /Native sign-in/u })).toContainText("Opt-in");
  await expect(table.getByRole("row", { name: /MCP agent access/u })).toContainText("Preview");
  await expect(support).toContainText(honoPackage.engines.node);
  await expect(support).toContainText(honoPackage.peerDependencies.hono);
  await expect(support.getByRole("link", { name: "release notes" })).toHaveAttribute(
    "href",
    "https://github.com/santi020k/auth/releases",
  );
  await expect(support.getByRole("link", { name: "Report a vulnerability privately" })).toHaveAttribute(
    "href",
    "https://github.com/santi020k/auth/security/advisories/new",
  );
});

test("documents package responsibilities and secure operating boundaries", async ({ page }) => {
  await page.goto("/packages");
  await expect(page).toHaveTitle("Package guide · Auth by santi020k");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Install only the authentication boundary you own.");
  await expect(page.getByText("@santi020k/auth-machine", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bound persistent rate-limit storage." })).toBeVisible();
  await expect(page.locator("#machine")).toContainText("Use revokeMachineCredential");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://auth.santi020k.com/packages");
});

test("serves an intentional not-found page", async ({ page }) => {
  const response = await page.goto("/does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("That route is outside the boundary.");
  await expect(page.getByRole("link", { name: "Return to auth" })).toHaveAttribute("href", "/");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "noindex, nofollow, max-image-preview:large, max-snippet:-1, max-video-preview:-1",
  );
});

test("serves generated identity and discovery assets", async ({ request }) => {
  const assets = [
    ["/favicon.svg", "image/svg+xml"],
    ["/mask-icon.svg", "image/svg+xml"],
    ["/maskable-icon.svg", "image/svg+xml"],
    ["/og/home.webp", "image/webp"],
    ["/og/multi-user.webp", "image/webp"],
    ["/og/packages.webp", "image/webp"],
    ["/site.webmanifest", "application/manifest+json"],
  ] as const;

  for (const [path, contentType] of assets) {
    const response = await request.get(path);
    expect(response.ok(), `${path} should be available`).toBe(true);
    expect(response.headers()["content-type"]).toContain(contentType);
  }
});

const routes = [
  "/",
  "/multi-user",
  "/packages",
  "/quickstart",
  "/blog",
  "/blog/shared-auth-separate-identities",
  "/does-not-exist",
] as const;

for (const colorScheme of ["light", "dark"] as const) {
  for (const route of routes) {
    test(`${route} remains accessible in ${colorScheme} mode`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto(route);
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);

      const results = await new AxeBuilder({ page }).analyze();
      const seriousViolations = results.violations.filter(
        ({ impact }) => impact === "critical" || impact === "serious",
      );
      expect(seriousViolations).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth),
      ).toBe(false);

      for (const link of await page.locator('a[href^="https://"]').all()) {
        await expect(link).toHaveAttribute("target", "_blank");
        const relationships = (await link.getAttribute("rel"))?.split(/\s+/u) ?? [];
        expect(relationships).toEqual(expect.arrayContaining(["noopener", "noreferrer"]));
      }
    });
    test(`${route} fits a 320px viewport in ${colorScheme} mode`, async ({ page }) => {
      await page.setViewportSize({ height: 740, width: 320 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth),
        route,
      ).toBe(false);
      await expect(page.getByRole("button", { name: "Open navigation" }).locator("svg")).toBeVisible();
    });
  }
}

test("mobile navigation closes with Escape, restores focus, and follows a route", async ({ page }) => {
  await page.setViewportSize({ height: 800, width: 375 });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Open navigation" });
  const dialog = page.getByRole("dialog", { name: "Documentation" });
  await trigger.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Close navigation" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();

  await trigger.click();
  await dialog.getByRole("link", { name: "Packages", exact: true }).click();
  await expect(page).toHaveURL(/\/packages$/u);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Install only the authentication boundary you own.");
  await expect(dialog).not.toBeVisible();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(dialog.getByRole("link", { name: "Packages", exact: true })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
});

test("short mobile navigation keeps every keyboard action reachable and dismisses from its backdrop", async ({
  page,
}) => {
  await page.setViewportSize({ height: 430, width: 320 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Open navigation" });
  const dialog = page.getByRole("dialog", { name: "Documentation" });
  await trigger.click();
  await expect(dialog.getByRole("button", { name: "Close navigation" })).toBeFocused();
  for (const name of ["Overview", "Quickstart", "Packages", "Multi-user", "Security", "Blog", "View the source"]) {
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("link", { name, exact: true })).toBeFocused();
  }
  await expect(dialog.getByRole("link", { name: "View the source", exact: true })).toBeInViewport();
  const bounds = await dialog.boundingBox();
  if (!bounds) throw new Error("The navigation dialog has no visible bounds");
  await page.mouse.click(bounds.x / 2, bounds.y / 2);
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`theme and controls survive route navigation with motion ${reducedMotion}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: "light", reducedMotion });
    await page.goto("/");
    await page.getByRole("button", { name: "Toggle color theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page
      .getByRole("navigation", { name: "Footer navigation" })
      .getByRole("link", { name: "Package guide" })
      .click();
    await expect(page).toHaveURL(/\/packages$/u);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const toc = page.getByRole("navigation", { name: "On this page" });
    const installLink = toc.getByRole("link", { name: /Install/u });
    await installLink.click();
    await expect(page).toHaveURL(/\/packages#install$/u);
    await expect(installLink).toHaveAttribute("aria-current", "location");
    await expect(page.getByRole("heading", { name: "Compose the smallest useful set." })).toBeInViewport();
    const tablist = page.getByRole("tablist", { name: "Package installation by responsibility" });
    await tablist.getByRole("tab", { name: "Machine auth" }).click();
    await expect(page.getByText(`pnpm add @santi020k/auth-machine@${packageVersion}`, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Toggle color theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("navigation", { name: "Footer navigation" }).getByRole("link", { name: "Home" }).click();
    await expect(page).toHaveURL("http://127.0.0.1:4393/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("heading", { name: "Shared code. Separate worlds." }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("heading", { name: "Shared code. Separate worlds." })).toBeVisible();
    if (reducedMotion === "reduce") {
      const durations = await page.evaluate(() => {
        const running = document.getAnimations().filter(({ playState }) => playState === "running");
        return running.map((animation) => animation.effect?.getComputedTiming().duration ?? 0);
      });
      expect(durations.every((duration) => typeof duration === "number" && duration <= 1)).toBe(true);
      const runningAnimationCount = () =>
        document.getAnimations().filter(({ playState }) => playState === "running").length;
      await expect.poll(() => page.evaluate(runningAnimationCount)).toBe(0);
    }
    expect(errors).toEqual([]);
  });
}

test("every indexable route uses its generated, cache-busted social image", async ({ page, request }) => {
  for (const route of Object.values(routeManifest.routes)) {
    const image = route.images.find(({ primary }) => primary);
    expect(image).toBeDefined();
    const imageURL = new URL(image?.url ?? "", "https://auth.santi020k.com");
    expect(imageURL.search).not.toBe("");
    await page.goto(route.pathname);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", imageURL.href);
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute("content", imageURL.href);
    const response = await request.get(`${imageURL.pathname}${imageURL.search}`);
    expect(response.ok()).toBe(true);
    expect(response.headers()["content-type"]).toContain("image/webp");
  }
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  for (const route of routes) {
    test(`${route} stays readable with mobile navigation`, async ({ page }) => {
      await page.setViewportSize({ height: 740, width: 320 });
      await page.goto(route);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
      const revealed = await page
        .locator("[data-ui-scroll-reveal]")
        .evaluateAll((elements) => elements.every((element) => element.checkVisibility({ checkOpacity: true })));
      expect(revealed, route).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth),
        route,
      ).toBe(false);
    });
  }

  test("follows a mobile navigation link", async ({ page }) => {
    await page.setViewportSize({ height: 740, width: 320 });
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "Mobile navigation" })
      .getByRole("link", { name: "Packages", exact: true })
      .click();
    await expect(page).toHaveURL(/\/packages$/u);
    await expect(page.getByRole("heading", { name: "Responsibility is the package boundary." })).toBeVisible();
  });
});
