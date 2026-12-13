import { connectSignIn } from "@santi020k/auth-lumen-web/flow";

class SignInElement extends HTMLElement {
  connectedCallback(): void {
    if (!this.hasAttribute("data-ready")) connectSignIn(this);
  }
}

if (!customElements.get("santi-auth-sign-in")) customElements.define("santi-auth-sign-in", SignInElement);
