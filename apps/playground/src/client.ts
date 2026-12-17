import { createSantiAuthHelpers, unwrapAuthResult } from "@santi020k/auth-client";

const authClient = createSantiAuthHelpers();

function requiredElement<T extends HTMLElement>(element: T | null): T {
  if (!element) throw new Error("Missing playground control.");
  return element;
}

const email = requiredElement(document.querySelector<HTMLInputElement>("#email"));
const otp = requiredElement(document.querySelector<HTMLInputElement>("#otp"));
const status = requiredElement(document.getElementById("status"));
const session = requiredElement(document.getElementById("session"));
const sessionState = requiredElement(document.getElementById("session-state"));
const machineResult = requiredElement(document.getElementById("machine-result"));
const withoutToken = requiredElement(document.getElementById("machine-without-token"));
const withToken = requiredElement(document.getElementById("machine-with-token"));
const controls = document.querySelectorAll<HTMLButtonElement>("main button");
let running = false;

function message(value: string, kind: "pending" | "success" | "error"): void {
  status.textContent = value;
  status.dataset.kind = kind;
}

async function refreshSession(): Promise<void> {
  try {
    const response = await fetch("/api/session", { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("Could not read the session response.");
    const identity: unknown = await response.json();
    if (identity === null) {
      sessionState.dataset.state = "signed-out";
      sessionState.textContent = "Signed out";
      session.textContent = "Signed out";
    } else if (typeof identity === "object" && "email" in identity && typeof identity.email === "string") {
      sessionState.dataset.state = "signed-in";
      sessionState.textContent = `Signed in as ${identity.email}`;
      session.textContent = JSON.stringify(identity, null, 2);
    } else {
      throw new Error("The session response was unexpected.");
    }
  } catch (error: unknown) {
    sessionState.dataset.state = "error";
    sessionState.textContent = "Session unavailable";
    session.textContent = "Could not read the session response.";
    throw error;
  }
}

async function run(action: () => Promise<string>): Promise<void> {
  if (running) return;
  running = true;
  controls.forEach((control) => control.setAttribute("aria-disabled", "true"));
  message("Working…", "pending");
  try {
    const result = await action();
    await refreshSession();
    message(result, "success");
  } catch (error: unknown) {
    message(error instanceof Error ? error.message : "Something went wrong.", "error");
  } finally {
    running = false;
    controls.forEach((control) => control.removeAttribute("aria-disabled"));
  }
}

async function signInForAgent(query: string): Promise<void> {
  const response = await fetch("/api/auth/sign-in/email-otp", {
    body: JSON.stringify({ email: email.value, otp: otp.value, oauth_query: query }),
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    method: "POST",
  });
  const result: unknown = await response.json();
  if (!response.ok || !result || typeof result !== "object" || !("url" in result) || typeof result.url !== "string") {
    throw new Error("Agent sign-in could not be completed.");
  }
  const redirect = new URL(result.url, window.location.origin);
  if (redirect.protocol !== "https:" && redirect.protocol !== "http:") {
    throw new Error("Unsupported agent callback URL.");
  }
  window.location.assign(redirect.href);
}

/** Parameters Better Auth adds when it signs an authorization request into the login page URL. */
const SIGNED_QUERY_PARAMS = ["sig", "exp", "ba_iat", "ba_param", "ba_pl"];

/**
 * After a passkey sign-in, return to the authorization request that sent the user here. The authorize endpoint checks
 * the client, callback, PKCE challenge, and resource again, so the signature is not needed.
 */
function resumeAgentAuthorization(): boolean {
  const query = new URLSearchParams(window.location.search);
  if (!query.has("sig") || !query.has("client_id")) return false;
  for (const name of SIGNED_QUERY_PARAMS) query.delete(name);
  // This fresh sign-in satisfies both requirements. Replaying max_age=0 would force another sign-in.
  query.delete("max_age");
  const prompts = (query.get("prompt") ?? "").split(/\s+/u).filter((prompt) => prompt !== "" && prompt !== "login");
  if (prompts.length > 0) query.set("prompt", prompts.join(" "));
  else query.delete("prompt");
  window.location.assign(`/api/auth/oauth2/authorize?${query}`);
  return true;
}

type LocalMessage = "latest-code" | "latest-link";

async function readLocalMailbox(
  message: LocalMessage,
): Promise<{ createdAt: number; email: string; otp: string } | null> {
  const response = await fetch(`/api/dev/${message}`, { cache: "no-store", headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("The local code inbox is unavailable.");
  const latest: unknown = await response.json();
  if (
    typeof latest !== "object" ||
    latest === null ||
    !("createdAt" in latest) ||
    typeof latest.createdAt !== "number" ||
    !("email" in latest) ||
    typeof latest.email !== "string" ||
    !("otp" in latest) ||
    typeof latest.otp !== "string"
  )
    return null;
  return { createdAt: latest.createdAt, email: latest.email, otp: latest.otp };
}

async function requestLocalMessage(message: LocalMessage, address: string): Promise<string> {
  const previous = await readLocalMailbox(message);
  unwrapAuthResult(
    message === "latest-code" ? await authClient.requestEmailOtp(address) : await authClient.requestMagicLink(address),
  );
  // The Worker acknowledges the request before the local mailbox write completes.
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const row = await readLocalMailbox(message);
    if (row?.email === address && row.createdAt > (previous?.createdAt ?? 0)) return row.otp;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 100);
    });
  }
  throw new Error("No new local message was captured for this email.");
}

requiredElement(document.getElementById("request-code")).addEventListener("submit", (event) => {
  event.preventDefault();
  void run(async () => {
    otp.value = "";
    const requestedEmail = email.value.trim().toLowerCase();
    const code = await requestLocalMessage("latest-code", requestedEmail);
    if (email.value.trim().toLowerCase() === requestedEmail) {
      otp.value = code;
      otp.focus();
      return "Code generated locally and filled in.";
    }
    return "Code generated. Restore the requested email and generate a new code to continue.";
  });
});

const localLink = requiredElement(document.querySelector<HTMLAnchorElement>("#local-link"));
requiredElement(document.getElementById("request-link")).addEventListener("click", () => {
  if (!email.reportValidity()) return;
  void run(async () => {
    localLink.hidden = true;
    localLink.href = await requestLocalMessage("latest-link", email.value.trim().toLowerCase());
    localLink.hidden = false;
    return "Sign-in link generated locally.";
  });
});

requiredElement(document.getElementById("sign-in")).addEventListener("submit", (event) => {
  event.preventDefault();
  if (!email.reportValidity()) return;
  void run(async () => {
    const query = new URLSearchParams(window.location.search);
    if (query.has("sig") && query.has("client_id")) {
      await signInForAgent(window.location.search.slice(1));
      return "Opening the agent consent screen…";
    }
    unwrapAuthResult(await authClient.signInWithEmailOtp(email.value, otp.value));
    otp.value = "";
    return "Signed in with the email code.";
  });
});

requiredElement(document.getElementById("add-passkey")).addEventListener("click", () => {
  void run(async () => {
    unwrapAuthResult(await authClient.addPasskey({ name: "Local platform passkey" }));
    return "Passkey added.";
  });
});

requiredElement(document.getElementById("use-passkey")).addEventListener("click", () => {
  void run(async () => {
    unwrapAuthResult(await authClient.signInWithPasskey({ autoFill: false }));
    if (resumeAgentAuthorization()) return "Opening the agent consent screen…";
    return "Signed in with a passkey.";
  });
});

requiredElement(document.getElementById("sign-out")).addEventListener("click", () => {
  void run(async () => {
    unwrapAuthResult(await authClient.signOut());
    return "Signed out.";
  });
});

requiredElement(document.getElementById("check-machine")).addEventListener("click", () => {
  void run(async () => {
    machineResult.hidden = true;
    const unauthenticated = await fetch("/api/dev/machine");
    const response = await fetch("/api/dev/machine-token");
    if (!response.ok) throw new Error("The local machine credential is unavailable.");
    const credential: unknown = await response.json();
    if (
      !credential ||
      typeof credential !== "object" ||
      !("token" in credential) ||
      typeof credential.token !== "string"
    ) {
      throw new Error("The local machine credential response was unexpected.");
    }
    const authenticated = await fetch("/api/dev/machine", {
      credentials: "omit",
      headers: { Authorization: `Bearer ${credential.token}` },
    });
    withoutToken.textContent = `HTTP ${unauthenticated.status}`;
    withToken.textContent = `HTTP ${authenticated.status}`;
    machineResult.hidden = false;
    if (unauthenticated.status !== 401 || authenticated.status !== 200) {
      throw new Error("The machine endpoint returned an unexpected status.");
    }
    return "Machine credential check passed.";
  });
});

requiredElement(document.getElementById("disconnect-agents")).addEventListener("click", () => {
  void run(async () => {
    const response = await fetch("/api/dev/agent/disconnect", { method: "POST" });
    if (!response.ok) throw new Error("Sign in locally to disconnect your agents.");
    return "Agents disconnected.";
  });
});

void run(() => Promise.resolve("Ready."));
