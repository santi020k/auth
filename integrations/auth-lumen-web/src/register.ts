// cspell:words labelledby inputmode describedby maxlength
import "@santi020k/lumen-elements/styles/foundation.css";
import "@santi020k/lumen-elements/styles/components/button.css";
import "@santi020k/lumen-elements/styles/components/card.css";
import "@santi020k/lumen-elements/styles/components/input.css";
import "@santi020k/lumen-elements/styles/components/label.css";
import "./sign-in.css";

import { defineLumenButton } from "@santi020k/lumen-elements/components/button";
import { defineLumenCard } from "@santi020k/lumen-elements/components/card";

import { connectSignIn, type SignInProvider } from "./flow";

defineLumenCard();
defineLumenButton();

class LumenAuthSignIn extends HTMLElement {
  static observedAttributes = ["base-url", "base-path", "providers", "success-path"];

  connectedCallback(): void {
    if (!this.firstElementChild) this.render();
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.render();
  }

  private render(): void {
    const card = document.createElement("lumen-card");
    card.setAttribute("density", "spacious");
    card.setAttribute("role", "region");
    const id = `sign-in-${crypto.randomUUID()}`;
    card.setAttribute("aria-labelledby", id);
    // Only the locally generated ID is interpolated into this static form.
    card.innerHTML = `
      <h1 id="${id}">Sign in</h1>
      <form method="post"><fieldset disabled>
        <div data-entry>
          <div class="field">
            <label class="ui-label" for="${id}-email">Email address</label>
            <input class="ui-input" id="${id}-email" type="email" autocomplete="email" required>
          </div>
          <button type="submit" class="ui-button ui-button--default ui-button--default-size">Email me a code</button>
          <div class="divider" data-divider hidden>or</div>
          <div data-providers></div>
          <div data-passkey hidden>
            <lumen-button variant="outline" data-use-passkey>Use a passkey</lumen-button>
          </div>
        </div>
        <div data-verify hidden>
          <p>Enter the six-digit code sent to <strong data-recipient></strong>.</p>
          <div class="field">
            <label class="ui-label" for="${id}-code">Sign-in code</label>
            <input class="ui-input" id="${id}-code" autocomplete="one-time-code" inputmode="numeric"
              aria-describedby="${id}-status" maxlength="6" pattern="[0-9]{6}" required disabled>
          </div>
          <button type="submit" class="ui-button ui-button--default ui-button--default-size">Verify code</button>
          <div class="links">
            <lumen-button variant="link" data-resend>Send a new code</lumen-button>
            <lumen-button variant="link" data-change>Change email</lumen-button>
          </div>
        </div>
      </fieldset></form>
      <p class="status" role="status" id="${id}-status"></p>`;
    const providers = JSON.parse(this.getAttribute("providers") ?? "[]") as readonly SignInProvider[];
    const buttons = providers.map(({ id: provider, label }) => {
      const button = document.createElement("lumen-button");
      button.setAttribute("variant", "outline");
      button.dataset.provider = provider;
      button.textContent = `Continue with ${label}`;
      return button;
    });
    card.querySelector("[data-providers]")?.append(...buttons);
    const origin = this.getAttribute("base-url");
    if (origin !== null) card.dataset.origin = origin;
    card.dataset.path = this.getAttribute("base-path") ?? "/api/auth";
    card.dataset.success = this.getAttribute("success-path") ?? "/";
    this.replaceChildren(card);
    connectSignIn(card);
  }
}

if (!customElements.get("lumen-auth-sign-in")) customElements.define("lumen-auth-sign-in", LumenAuthSignIn);
