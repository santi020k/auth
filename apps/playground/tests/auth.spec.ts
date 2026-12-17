import { once } from "node:events";
import { createServer } from "node:http";

import { expect, test as base } from "@playwright/test";

import { callAgentTool, exerciseAgentConnector } from "./agent-flow.js";

const test = base.extend<{ agentCallback: string }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured fixture argument.
  agentCallback: async ({}, use) => {
    const server = createServer((_request, response) => {
      response.end("Agent callback received");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing agent callback port");
      await use(`http://127.0.0.1:${address.port}/oauth/callback`);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  },
});

test("uses the documentation navigation and theme on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const navigation = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(navigation.getByRole("link", { name: "Quickstart" })).toHaveAttribute(
    "href",
    "https://auth.santi020k.com/quickstart",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Toggle color theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("navigation", { name: "Footer navigation" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

for (const path of ["/sign-in", "/sign-in/elements", "/sign-in/react"]) {
  test(`${path} recovers from an invalid code and lets the user change address`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.route("**/email-otp/send-verification-otp", (route) => route.fulfill({ json: { success: true } }));
    const invalidCode = { code: "INVALID_OTP", message: "Invalid code" };
    await page.route("**/sign-in/email-otp", (route) => route.fulfill({ status: 400, json: invalidCode }));
    await page.goto(path);
    await page.getByLabel("Email address").fill("member@example.com");
    await page.getByRole("button", { name: "Email me a code" }).click();
    const code = page.getByLabel("Sign-in code");
    await code.fill("000000");
    await code.press("Enter");
    await expect(page.getByRole("status")).toHaveText("Invalid code");
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    await expect(code).toBeFocused();
    await expect(code).toHaveAttribute("aria-invalid", "true");
    await code.press("1");
    await expect(code).toHaveValue("1");
    await expect(code).not.toHaveAttribute("aria-invalid");
    await expect(page.getByRole("status")).toBeEmpty();
    await page.getByRole("button", { name: "Send a new code" }).click();
    await expect(page.getByRole("status")).toHaveText("A new code was requested.");
    await expect(code).toBeFocused();
    await expect(code).toHaveValue("");
    await page.getByRole("button", { name: "Change email" }).click();
    await expect(page.getByLabel("Email address")).toBeFocused();
    await expect(page.getByLabel("Email address")).toHaveValue("member@example.com");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });
}

for (const path of ["/sign-in", "/sign-in/elements", "/sign-in/react"]) {
  test(`${path} opens the selected provider and explains a failed return`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.route("https://idp.example.com/**", (route) => route.fulfill({ body: "Identity provider" }));
    let body: unknown;
    await page.route("**/api/auth/sign-in/social", (route) => {
      body = route.request().postDataJSON();
      return route.fulfill({ json: { redirect: false, url: "https://idp.example.com/authorize" } });
    });
    await page.goto(`${path}?error=access_denied&error_description=Untrusted+text`);
    await expect(page.getByRole("status")).toHaveText(
      "We couldn't sign you in with that provider. Try again or use another method.",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.getByRole("button", { name: "Continue with Example SSO" }).click();
    await page.waitForURL("https://idp.example.com/authorize");
    expect(body).toEqual({
      callbackURL: "http://localhost:8793/",
      disableRedirect: true,
      errorCallbackURL: expect.stringMatching(new RegExp(`^http://localhost:8793${path}/?$`, "u")),
      provider: "example",
    });
  });
}

test("signs in from an email link only after the user continues, and only once", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Generate sign-in link" }).click();
  const link = page.getByRole("link", { name: "Open the sign-in link" });
  await expect(link).toBeVisible();
  const url = (await link.getAttribute("href")) ?? "";
  expect(url).toMatch(/^http:\/\/localhost:8793\/sign-in\/link#token=[A-Za-z]{32}$/u);
  await link.click();
  await expect(page.getByRole("heading", { name: "Finish signing in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  await expect(page).toHaveURL(/\/sign-in\/link\/?$/u);
  expect(await (await page.request.get("/api/session")).json()).toBeNull();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("#session-state")).toHaveText("Signed in as owner@example.com");

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator("#session-state")).toHaveText("Signed out");
  await page.goto(url);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("status")).toHaveText("This sign-in link is invalid or has expired. Request a new one.");
});

test("registers a passkey and verifies user-approved agent access", async ({ agentCallback, page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const authenticator = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      automaticPresenceSimulation: true,
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      protocol: "ctap2",
      transport: "internal",
    },
  });

  try {
    await page.goto("/");
    await expect(page).toHaveTitle("Playground · Auth by santi020k");
    await expect(page.getByRole("navigation", { name: "Primary navigation" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/u);

    const browserSessionOnly = await page.request.get("/api/dev/machine", {
      headers: { Cookie: "session=valid" },
    });
    expect(browserSessionOnly.status()).toBe(401);
    expect(browserSessionOnly.headers()["cache-control"]).toBe("no-store");

    const tokenResponse = await page.request.get("/api/dev/machine-token");
    expect(tokenResponse.status()).toBe(200);
    const tokenBody: unknown = await tokenResponse.json();
    expect(tokenBody).toEqual({ token: expect.stringMatching(/^sma_local-playground_/u) });
    if (
      typeof tokenBody !== "object" ||
      tokenBody === null ||
      !("token" in tokenBody) ||
      typeof tokenBody.token !== "string"
    ) {
      throw new Error("playground_machine_token_invalid");
    }
    const machineResponse = await page.request.get("/api/dev/machine", {
      headers: { Authorization: `Bearer ${tokenBody.token}` },
    });
    expect(machineResponse.status()).toBe(200);
    expect(await machineResponse.json()).toEqual({ message: "machine credential accepted" });
    const browserSessionResponse = await page.request.get("/api/session", {
      headers: { Authorization: `Bearer ${tokenBody.token}` },
    });
    expect(browserSessionResponse.status()).toBe(200);
    expect(await browserSessionResponse.json()).toBeNull();

    await page.goto("/sign-in");
    await page.getByLabel("Email address").fill("owner@example.com");
    const previous = (await (await page.request.get("/api/dev/latest-code")).json()) as { createdAt: number } | null;
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(page.getByLabel("Sign-in code")).toBeFocused();
    await expect
      .poll(async () => {
        const result = (await (await page.request.get("/api/dev/latest-code")).json()) as { createdAt: number } | null;
        return result?.createdAt ?? 0;
      })
      .toBeGreaterThan(previous?.createdAt ?? 0);
    const mailbox = await page.request.get("/api/dev/latest-code");
    const latest = (await mailbox.json()) as { otp: string };
    await page.getByLabel("Sign-in code").fill(latest.otp);
    await page.getByLabel("Sign-in code").press("Enter");
    await expect(page.locator("#session-state")).toHaveText("Signed in as owner@example.com");
    const cookies = await page.context().cookies();
    expect(cookies.some((cookie) => cookie.name.endsWith(".session_token") && cookie.httpOnly)).toBe(true);
    await page.reload();
    await expect(page.locator("#session-state")).toHaveText("Signed in as owner@example.com");
    await page.getByText("Session response", { exact: true }).click();
    await expect(page.locator("#session")).toBeVisible();
    await expect(page.locator("#session")).toContainText("owner@example.com");
    await page.getByText("Session response", { exact: true }).click();

    await page.getByRole("button", { name: "Run credential check" }).click();
    await expect(page.locator("#status")).toHaveText("Machine credential check passed.");
    await expect(page.locator("#machine-result")).toBeVisible();
    await expect(page.locator("#machine-without-token")).toHaveText("HTTP 401");
    await expect(page.locator("#machine-with-token")).toHaveText("HTTP 200");
    await expect(page.locator("#session-state")).toHaveText("Signed in as owner@example.com");

    await cdp.send("WebAuthn.setUserVerified", {
      authenticatorId: authenticator.authenticatorId,
      isUserVerified: false,
    });
    await page.getByRole("button", { name: "Add passkey" }).click();
    await expect(page.locator("#status")).toHaveAttribute("data-kind", "error");

    await cdp.send("WebAuthn.setUserVerified", {
      authenticatorId: authenticator.authenticatorId,
      isUserVerified: true,
    });
    await page.getByRole("button", { name: "Add passkey" }).click();
    await expect(page.locator("#status")).toHaveText("Passkey added.");

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator("#status")).toHaveText("Signed out.");
    await expect(page.locator("#session")).toHaveText("Signed out");

    await cdp.send("WebAuthn.setUserVerified", {
      authenticatorId: authenticator.authenticatorId,
      isUserVerified: false,
    });
    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator("#session")).toHaveText("Signed out");
    await expect(page.locator("#status")).toHaveAttribute("data-kind", "error");

    await cdp.send("WebAuthn.setUserVerified", {
      authenticatorId: authenticator.authenticatorId,
      isUserVerified: true,
    });
    await page.goto("/sign-in/react");
    await page.getByRole("button", { name: "Use a passkey" }).click();
    await expect(page.locator("#session-state")).toHaveText("Signed in as owner@example.com");
    await page.getByText("Session response", { exact: true }).click();
    await expect(page.locator("#session")).toContainText("owner@example.com");

    const agentToken = await exerciseAgentConnector(page, agentCallback);
    expect((await callAgentTool(page, agentToken)).status()).toBe(200);
    const revokeResponse = await page.request.post("/api/dev/revoke-owner");
    expect(revokeResponse.status()).toBe(200);
    expect((await callAgentTool(page, agentToken)).status()).toBe(401);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator("#session")).toHaveText("Signed out");

    await page.getByRole("button", { name: "Use passkey" }).click();
    await expect(page.locator("#session")).toHaveText("Signed out");
    await expect(page.locator("#status")).toHaveAttribute("data-kind", "error");
  } finally {
    await cdp.send("WebAuthn.removeVirtualAuthenticator", {
      authenticatorId: authenticator.authenticatorId,
    });
    await cdp.send("WebAuthn.disable");
    await cdp.detach();
  }
});
