import { createSantiAuthHelpers } from "@santi020k/auth-client";

/** One configured `socialProviders` or `oidcProviders` entry and the name people know it by. */
export interface SignInProvider {
  id: string;
  label: string;
}

function required<T extends Element>(element: T | null): T {
  if (!element) throw new Error("Missing sign-in control.");
  return element;
}

export function connectSignIn(root: HTMLElement): void {
  const form = required(root.querySelector<HTMLFormElement>("form"));
  const controls = required(root.querySelector<HTMLFieldSetElement>("fieldset"));
  const email = required(root.querySelector<HTMLInputElement>('[type="email"]'));
  const code = required(root.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]'));
  const entry = required(root.querySelector<HTMLElement>("[data-entry]"));
  const verify = required(root.querySelector<HTMLElement>("[data-verify]"));
  const recipient = required(root.querySelector<HTMLElement>("[data-recipient]"));
  const status = required(root.querySelector<HTMLElement>('[role="status"]'));
  let destination: URL;
  let auth: ReturnType<typeof createSantiAuthHelpers>;
  try {
    const path = root.dataset.success ?? "/";
    destination = new URL(path, window.location.origin);
    if (!path.startsWith("/") || destination.origin !== window.location.origin) throw new Error("Invalid success path");
    auth = createSantiAuthHelpers({
      ...(root.dataset.origin === undefined ? {} : { baseURL: root.dataset.origin }),
      basePath: root.dataset.path as `/${string}`,
    });
  } catch {
    status.textContent = "Sign-in is unavailable.";
    return;
  }

  const title = required(root.querySelector("h1"));
  const setStep = (verifyCode: boolean) => {
    title.textContent = verifyCode ? "Check your email" : "Sign in";
    entry.hidden = verifyCode;
    email.disabled = verifyCode;
    verify.hidden = !verifyCode;
    code.disabled = !verifyCode;
    code.removeAttribute("aria-invalid");
    code.value = "";
    (verifyCode ? code : email).focus();
  };

  const restoreFocus = (previousFocus: Element | null) => {
    if (document.activeElement === document.body && previousFocus instanceof HTMLElement) previousFocus.focus();
  };

  const signInWithProvider = async (provider: string) => {
    const returnURL = new URL(window.location.href);
    returnURL.hash = "";
    returnURL.searchParams.delete("error");
    returnURL.searchParams.delete("error_description");
    const result = await auth.signInWithSocial(provider, {
      callbackURL: destination.href,
      disableRedirect: true,
      errorCallbackURL: returnURL.href,
    });
    if (result.ok && result.data.url) window.location.assign(result.data.url);
    return result;
  };

  const run = async (action: "send" | "verify" | "passkey" | "provider", provider = "") => {
    if (controls.disabled) return;
    const previousFocus = document.activeElement;
    controls.disabled = true;
    form.setAttribute("aria-busy", "true");
    delete status.dataset.kind;
    status.textContent = {
      send: "Sending a code…",
      verify: "Checking your code…",
      passkey: "Waiting for your passkey…",
      provider: "Opening your sign-in provider…",
    }[action];
    try {
      const address = email.value.trim();
      const operations = {
        passkey: () => auth.signInWithPasskey(),
        provider: () => signInWithProvider(provider),
        send: () => auth.requestEmailOtp(address),
        verify: () => auth.signInWithEmailOtp(address, code.value),
      };
      const result = await operations[action]();
      if (!root.isConnected) return;
      if (!result.ok) {
        status.dataset.kind = "error";
        status.textContent = result.error.message;
        if (action === "verify" && result.error.code === "invalid_otp") {
          controls.disabled = false;
          code.setAttribute("aria-invalid", "true");
          code.focus();
          code.select();
        }
        return;
      }
      if (action === "send") {
        controls.disabled = false;
        recipient.textContent = address;
        status.textContent = verify.hidden ? "" : "A new code was requested.";
        setStep(true);
        return;
      }
      // The browser is already leaving for the provider.
      if (action === "provider") return;
      status.textContent = "Signed in.";
      window.location.assign(destination.href);
    } finally {
      form.removeAttribute("aria-busy");
      controls.disabled = false;
      restoreFocus(previousFocus);
    }
  };
  code.addEventListener("input", () => {
    if (code.hasAttribute("aria-invalid")) {
      code.removeAttribute("aria-invalid");
      status.textContent = "";
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void run(verify.hidden ? "send" : "verify");
  });
  required(root.querySelector("[data-change]")).addEventListener("click", () => {
    if (controls.disabled) return;
    status.textContent = "";
    setStep(false);
  });
  required(root.querySelector("[data-resend]")).addEventListener("click", () => {
    void run("send");
  });
  required(root.querySelector("[data-use-passkey]")).addEventListener("click", () => {
    void run("passkey");
  });
  const providers = root.querySelectorAll<HTMLElement>("[data-provider]");
  providers.forEach((button) => {
    button.addEventListener("click", () => {
      void run("provider", button.dataset.provider);
    });
  });
  required(root.querySelector<HTMLElement>("[data-passkey]")).hidden = !window.PublicKeyCredential;
  required(root.querySelector<HTMLElement>("[data-divider]")).hidden =
    providers.length === 0 && !window.PublicKeyCredential;
  // A failed provider sign-in returns here with a code. Its text comes from the URL, so never display it.
  if (new URLSearchParams(window.location.search).has("error")) {
    status.dataset.kind = "error";
    status.textContent = "We couldn't sign you in with that provider. Try again or use another method.";
  }
  controls.disabled = false;
  root.setAttribute("data-ready", "");
}
