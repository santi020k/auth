import { createHash, randomBytes } from "node:crypto";

import { expect, type Page } from "@playwright/test";

const MCP_PATH = "/api/dev/agent/mcp";
const CONNECTIONS_PATH = "/api/dev/agent/connections";
const ORIGIN = "http://localhost:8793";
const resource = ORIGIN + MCP_PATH;
const tokenPath = "/api/auth/oauth2/token";

export async function callAgentTool(
  page: Page,
  token?: string,
  name = "get_status",
  args: Record<string, string> = {},
) {
  return page.request.post(MCP_PATH, {
    headers: {
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
}

const invitation = { calendar: "Work", guest: "ana@example.com", startsAt: "2027-01-20T15:00:00Z" };

async function draftInvitation(page: Page, token: string, guest = invitation.guest) {
  const response = await callAgentTool(page, token, "draft_invitation", { ...invitation, guest });
  const body = (await response.json()) as { result?: { structuredContent?: { reviewUrl?: string } } };
  const url = body.result?.structuredContent?.reviewUrl;
  if (!url) throw new Error("Agent did not return a review link");
  expect(new URL(url).origin).toBe(ORIGIN);
  return url;
}

async function exerciseInvitationApproval(page: Page, token: string) {
  const url = await draftInvitation(page, token);
  const changed = await draftInvitation(page, token, "lee@example.com");
  expect(changed).not.toBe(url);
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Review mock invitation" })).toBeVisible();
  for (const value of ["Work", "ana@example.com", "2027-01-20T15:00:00.000Z"])
    await expect(page.getByText(value, { exact: true })).toBeVisible();
  const decision = { form: { decision: "approve" }, headers: { Origin: ORIGIN } };
  expect((await page.request.post(url, { ...decision, headers: { Origin: "https://unknown.example" } })).status()).toBe(
    403,
  );
  expect(
    (
      await page.request.post(url, {
        ...decision,
        headers: { Origin: ORIGIN, Cookie: "", Authorization: `Bearer ${token}` },
      })
    ).status(),
  ).toBe(409);
  expect(
    (await page.request.post(url, { ...decision, form: { decision: "approve", guest: "lee@example.com" } })).status(),
  ).toBe(400);
  await page.getByRole("button", { name: "Approve and send" }).click();
  await expect(page.getByText("Mock invitation sent.", { exact: true })).toBeVisible();
  expect((await page.request.post(url, decision)).status()).toBe(409);
  await page.goto(changed);
  await expect(page.getByText("lee@example.com", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Deny" }).click();
  await expect(page.getByText("Invitation denied.", { exact: true })).toBeVisible();
  expect((await page.request.post(changed, decision)).status()).toBe(409);
}

async function exerciseSingleDisconnect(page: Page, clientId: string, token: string) {
  await page.goto(CONNECTIONS_PATH);
  const agent = page.getByRole("region", { name: "Playground test agent" });
  await expect(agent.getByText(clientId, { exact: true })).toBeVisible();
  await expect(agent.getByText("Active", { exact: true })).toBeVisible();
  const form = { client_id: clientId };
  const crossOrigin = { form, headers: { Origin: "https://unknown.example" } };
  expect((await page.request.post(CONNECTIONS_PATH, crossOrigin)).status()).toBe(403);
  const bearerOnly = { form, headers: { Authorization: `Bearer ${token}`, Cookie: "", Origin: ORIGIN } };
  expect((await page.request.post(CONNECTIONS_PATH, bearerOnly)).status()).toBe(401);
  expect((await callAgentTool(page, token)).status()).toBe(200);
  await agent.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByText("No agents are connected.", { exact: true })).toBeVisible();
  expect((await callAgentTool(page, token)).status()).toBe(401);
}

export async function exerciseAgentConnector(page: Page, callback: string): Promise<string> {
  const unauthenticated = await callAgentTool(page);
  expect(unauthenticated.status()).toBe(401);
  const challenge = unauthenticated.headers()["www-authenticate"] ?? "";
  expect(challenge).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource${MCP_PATH}"`);
  expect(challenge).not.toContain("offline_access");

  const protectedResource = await page.request.get(`/.well-known/oauth-protected-resource${MCP_PATH}`);
  expect(protectedResource.ok()).toBe(true);
  expect(await protectedResource.json()).toMatchObject({
    resource,
    authorization_servers: [`${ORIGIN}/api/auth`],
  });
  const issuerResponse = await page.request.get("/.well-known/oauth-authorization-server/api/auth");
  expect(issuerResponse.ok()).toBe(true);
  expect(await issuerResponse.json()).toMatchObject({
    issuer: `${ORIGIN}/api/auth`,
    code_challenge_methods_supported: ["S256"],
    token_endpoint: ORIGIN + tokenPath,
  });

  const registration = await page.request.post("/api/auth/oauth2/register", {
    data: {
      client_name: "Playground test agent",
      redirect_uris: [callback],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
    },
  });
  expect(registration.ok(), await registration.text()).toBe(true);
  const registered = (await registration.json()) as { client_id: string };
  const clientId = registered.client_id;

  const verifier = createHash("sha256").update(randomBytes(32)).digest("base64url");
  const challengeDigest = createHash("sha256").update(verifier).digest("base64url");
  const state = createHash("sha256").update(randomBytes(18)).digest("base64url");
  const parameters = new URLSearchParams({
    client_id: clientId,
    code_challenge: challengeDigest,
    code_challenge_method: "S256",
    redirect_uri: callback,
    resource,
    response_type: "code",
    scope: "playground:read offline_access",
    state,
  });

  const consentURL = /\/api\/dev\/agent\/consent\?/u;
  const openConsent = async (signIn?: "code" | "passkey") => {
    await page.goto(`/api/auth/oauth2/authorize?${parameters}`);
    if (signIn) await expect(page).toHaveURL(/\/\?[^#]+sig=/u);
    if (signIn === "code") {
      // Simulate the previous mailbox row still being visible on the first read after sending.
      const mailbox = await page.request.get("/api/dev/latest-code");
      const previous = (await mailbox.json()) as { createdAt: number } | null;
      const createdAt = previous?.createdAt ?? 0;
      await page.route(
        "**/api/dev/latest-code",
        (route) => route.fulfill({ json: { createdAt, email: "owner@example.com", otp: "stale" } }),
        { times: 2 },
      );
      await page.getByRole("button", { name: "Generate local code" }).click();
      await expect(page.locator("#status")).toHaveText("Code generated locally and filled in.");
      await page.getByRole("button", { name: "Verify code" }).click();
    } else if (signIn === "passkey") {
      await page.getByRole("button", { name: "Use passkey" }).click();
    }
    await expect(page).toHaveURL(consentURL);
    await expect(page.getByText(/Playground test agent requests access/u)).toBeVisible();
    await expect(page.getByText(new URL(callback).origin, { exact: true })).toBeVisible();
  };
  const exchange = async () => {
    await page.getByRole("button", { name: "Approve" }).click();
    await expect(page).toHaveURL(new RegExp(`^${callback}\\?`, "u"));
    const result = new URL(page.url()).searchParams;
    expect(result.get("state")).toBe(state);
    const code = result.get("code") ?? "";
    expect(code).not.toBe("");
    const body = {
      client_id: clientId,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: callback,
      resource,
    };
    const wrongVerifier = await page.request.post(tokenPath, {
      form: { ...body, code_verifier: createHash("sha256").update("wrong verifier").digest("base64url") },
    });
    expect(wrongVerifier.status()).toBe(400);
    const redeemed = await page.request.post(tokenPath, { form: body });
    expect(redeemed.ok(), await redeemed.text()).toBe(true);
    return (await redeemed.json()) as { access_token: string; refresh_token?: string };
  };
  const refresh = (refreshToken: string) =>
    page.request.post(tokenPath, {
      form: { client_id: clientId, grant_type: "refresh_token", refresh_token: refreshToken, resource },
    });

  const rejectedOrigin = await page.request.post(MCP_PATH, { headers: { Origin: "https://unknown.example" } });
  expect(rejectedOrigin.status()).toBe(403);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator("#session")).toHaveText("Signed out");
  await openConsent("code");
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCSS("border-radius", "8px");
  await page.getByRole("button", { name: "Deny" }).click();
  await expect(page).toHaveURL(/error=access_denied/u);
  await openConsent();
  const first = await exchange();
  expect(first.refresh_token).toBeTruthy();
  const toolResult = await callAgentTool(page, first.access_token);
  expect(toolResult.ok(), await toolResult.text()).toBe(true);
  expect(await toolResult.json()).toMatchObject({ result: { content: [{ text: "Agent access is active." }] } });
  const unavailable = await callAgentTool(page, first.access_token, "draft_invitation", invitation);
  const unavailableResult = (await unavailable.json()) as { result?: { isError?: boolean }; error?: unknown };
  expect(Boolean(unavailableResult.error || unavailableResult.result?.isError)).toBe(true);
  const browserSession = await page.request.get("/api/session", {
    headers: { Authorization: `Bearer ${first.access_token}`, Cookie: "" },
  });
  expect(await browserSession.json()).toBeNull();

  const refreshed = await refresh(first.refresh_token ?? "");
  expect(refreshed.ok(), await refreshed.text()).toBe(true);
  const renewed = (await refreshed.json()) as { access_token: string; refresh_token: string };
  expect(renewed.refresh_token).not.toBe(first.refresh_token);
  parameters.set("scope", "offline_access");
  parameters.set("prompt", "consent");
  await openConsent();
  const statusOnly = await exchange();
  const forbiddenTool = await callAgentTool(page, statusOnly.access_token);
  expect(forbiddenTool.status()).toBe(403);
  expect(await forbiddenTool.json()).toEqual({ error: "insufficient_scope" });
  parameters.set("scope", "playground:read invitation:draft offline_access");
  parameters.delete("prompt");

  const browser = await page.goto("/");
  expect(browser?.ok()).toBe(true);
  await page.getByRole("button", { name: "Disconnect all agents" }).click();
  await expect(page.locator("#status")).toHaveText("Agents disconnected.");
  expect((await callAgentTool(page, renewed.access_token)).status()).toBe(401);
  expect((await refresh(renewed.refresh_token)).status()).toBe(400);

  await openConsent();
  const next = await exchange();
  expect((await callAgentTool(page, renewed.access_token)).status()).toBe(401);
  expect((await callAgentTool(page, next.access_token)).status()).toBe(200);
  await exerciseInvitationApproval(page, next.access_token);
  const disconnected = await draftInvitation(page, next.access_token);
  await page.goto("/");
  await page.getByRole("button", { name: "Disconnect all agents" }).click();
  await expect(page.locator("#status")).toHaveText("Agents disconnected.");
  expect((await page.request.get(disconnected)).status()).toBe(404);
  expect(
    (await page.request.post(disconnected, { headers: { Origin: ORIGIN }, form: { decision: "approve" } })).status(),
  ).toBe(409);
  await openConsent();
  await exerciseSingleDisconnect(page, clientId, (await exchange()).access_token);
  await openConsent();
  const beforeSignOut = await exchange();
  await page.goto("/");
  expect((await callAgentTool(page, beforeSignOut.access_token)).status()).toBe(200);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator("#session")).toHaveText("Signed out");
  expect((await callAgentTool(page, beforeSignOut.access_token)).status()).toBe(401);
  expect((await refresh(beforeSignOut.refresh_token ?? "")).status()).toBe(400);

  parameters.set("prompt", "login consent");
  parameters.set("max_age", "0");
  await openConsent("passkey");
  const consentQuery = new URL(page.url()).searchParams;
  expect(consentQuery.get("prompt")).toBe("consent");
  expect(consentQuery.has("max_age")).toBe(false);
  const reconnected = await exchange();
  await page.goto("/");
  return reconnected.access_token;
}
