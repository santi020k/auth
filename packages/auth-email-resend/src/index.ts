const RESEND_ENDPOINT = "https://api.resend.com/emails";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const CODE_PATTERN = /^\d{6}$/u;
const DEFAULT_TIMEOUT_MS = 10_000;

export type AuthEmailLocale = "en" | "es";

const LOCALES: readonly AuthEmailLocale[] = ["en", "es"];
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** An unsupported locale, for example one read from a request header, falls back to English instead of failing. */
function resolveLocale(value: unknown): AuthEmailLocale {
  return LOCALES.find((locale) => locale === value) ?? "en";
}

export interface LoginCodeEmailInput {
  appName: string;
  email: string;
  expiresInMinutes?: number;
  locale?: AuthEmailLocale;
  otp: string;
}

export interface MagicLinkEmailInput {
  appName: string;
  email: string;
  expiresInMinutes?: number;
  locale?: AuthEmailLocale;
  /** The complete sign-in link. Never log it. */
  url: string;
}

export interface RenderedEmail {
  html: string;
  subject: string;
  text: string;
  to: string;
}

interface ResendDeliveryOptions {
  apiKey: string;
  hooks?: AuthEmailDeliveryHooks;
  fetch?: typeof fetch;
  from: string;
  /** Milliseconds before an unresponsive Resend request is aborted. Defaults to 10000. */
  timeoutMs?: number;
}

export interface ResendLoginCodeEmailOptions extends ResendDeliveryOptions {
  renderEmail?: LoginCodeEmailRenderer;
}

export interface ResendMagicLinkEmailOptions extends ResendDeliveryOptions {
  renderEmail?: MagicLinkEmailRenderer;
}

export interface LoginCodeEmailTemplateInput {
  appName: string;
  email: string;
  expiresInMinutes: number;
  locale: AuthEmailLocale;
  otp: string;
}

export type LoginCodeEmailRenderer = (input: LoginCodeEmailInput) => RenderedEmail;
export type MagicLinkEmailRenderer = (input: MagicLinkEmailInput) => RenderedEmail;

export interface AuthEmailDeliveryMetadata {
  locale: AuthEmailLocale;
  provider: "development-mailbox" | "resend";
  recipient: string;
}

export interface AuthEmailDeliveryReceipt extends AuthEmailDeliveryMetadata {
  messageId: string | null;
  providerRequestId: string | null;
}

export interface AuthEmailDeliveryFailure extends AuthEmailDeliveryMetadata {
  providerRequestId: string | null;
  status: number | null;
}

export interface AuthEmailDeliveryHooks {
  onAttempt?: (metadata: AuthEmailDeliveryMetadata) => Promise<void> | void;
  onDelivered?: (receipt: AuthEmailDeliveryReceipt) => Promise<void> | void;
  onFailed?: (failure: AuthEmailDeliveryFailure) => Promise<void> | void;
}

export interface LoginCodeEmailTemplate {
  html(input: LoginCodeEmailTemplateInput): string;
  subject(input: LoginCodeEmailTemplateInput): string;
  text(input: LoginCodeEmailTemplateInput): string;
}

export type LoginCodeEmailTemplates = Partial<Record<AuthEmailLocale, LoginCodeEmailTemplate>>;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function requiredText(value: string, code: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error(code);
  return normalized;
}

function normalizeEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) throw new Error("auth_email_recipient_invalid");
  return email;
}

function positiveExpiry(value: number | undefined): number {
  const expiry = value ?? 10;
  if (!Number.isSafeInteger(expiry) || expiry <= 0) throw new Error("auth_email_expiry_invalid");
  return expiry;
}

function positiveTimeout(value: number | undefined): number {
  const timeout = value ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeout) || timeout <= 0) throw new Error("auth_email_timeout_invalid");
  return timeout;
}

function resolveTemplateInput(input: LoginCodeEmailInput): LoginCodeEmailTemplateInput {
  const appName = requiredText(input.appName, "auth_email_app_name_invalid");
  const email = normalizeEmail(input.email);
  if (!CODE_PATTERN.test(input.otp)) throw new Error("auth_email_code_invalid");
  return {
    appName,
    email,
    expiresInMinutes: positiveExpiry(input.expiresInMinutes),
    locale: resolveLocale(input.locale),
    otp: input.otp,
  };
}

const DEFAULT_TEMPLATES: Record<AuthEmailLocale, LoginCodeEmailTemplate> = {
  en: {
    html: ({ appName, expiresInMinutes, otp }) =>
      `<p>Your ${escapeHtml(appName)} verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:.2em">${escapeHtml(otp)}</p><p>It expires in ${expiresInMinutes} minutes.</p>`,
    // The subject never includes the code: lock screens, notifications and inbox lists show subjects.
    subject: ({ appName }) => `Your ${appName} sign-in code`,
    text: ({ appName, expiresInMinutes, otp }) =>
      `Your ${appName} verification code is ${otp}. It expires in ${expiresInMinutes} minutes.`,
  },
  es: {
    html: ({ appName, expiresInMinutes, otp }) =>
      `<p>Tu código de verificación para ${escapeHtml(appName)} es:</p><p style="font-size:28px;font-weight:700;letter-spacing:.2em">${escapeHtml(otp)}</p><p>Vence en ${expiresInMinutes} minutos.</p>`,
    subject: ({ appName }) => `Tu código de ${appName}`,
    text: ({ appName, expiresInMinutes, otp }) =>
      `Tu código de verificación para ${appName} es ${otp}. Vence en ${expiresInMinutes} minutos.`,
  },
};

export function createLoginCodeEmailRenderer(templates: LoginCodeEmailTemplates = {}): LoginCodeEmailRenderer {
  return (input) => {
    const resolved = resolveTemplateInput(input);
    const template = templates[resolved.locale] ?? DEFAULT_TEMPLATES[resolved.locale];
    return {
      html: template.html(resolved),
      subject: template.subject(resolved),
      text: template.text(resolved),
      to: resolved.email,
    };
  };
}

export function renderLoginCodeEmail(input: LoginCodeEmailInput): RenderedEmail {
  return createLoginCodeEmailRenderer()(input);
}

function resolveMagicLinkURL(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  const local = url !== null && LOCAL_HOSTS.has(url.hostname);
  if (!url || url.username || url.password || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("auth_email_magic_link_invalid");
  }
  return url.href;
}

const MAGIC_LINK_COPY: Record<
  AuthEmailLocale,
  { action: string; expires(minutes: number): string; ignore: string; subject(appName: string): string }
> = {
  en: {
    action: "Sign in",
    expires: (minutes) => `This link works once and expires in ${minutes} minutes.`,
    ignore: "If you did not request it, you can ignore this email.",
    subject: (appName) => `Sign in to ${appName}`,
  },
  es: {
    action: "Iniciar sesión",
    expires: (minutes) => `Este enlace funciona una sola vez y vence en ${minutes} minutos.`,
    ignore: "Si no lo solicitaste, puedes ignorar este correo.",
    subject: (appName) => `Inicia sesión en ${appName}`,
  },
};

export function renderMagicLinkEmail(input: MagicLinkEmailInput): RenderedEmail {
  const appName = requiredText(input.appName, "auth_email_app_name_invalid");
  const to = normalizeEmail(input.email);
  const url = resolveMagicLinkURL(input.url);
  const copy = MAGIC_LINK_COPY[resolveLocale(input.locale)];
  const subject = copy.subject(appName);
  const notes = [copy.expires(positiveExpiry(input.expiresInMinutes)), copy.ignore];
  return {
    html: `<p>${escapeHtml(subject)}:</p><p><a href="${escapeHtml(url)}" style="font-size:18px;font-weight:700">${copy.action}</a></p>${notes.map((note) => `<p>${note}</p>`).join("")}`,
    subject,
    text: `${subject}: ${url}\n\n${notes.join(" ")}`,
    to,
  };
}

export class AuthEmailDeliveryError extends Error {
  readonly providerRequestId: string | null;
  readonly status: number | null;

  constructor(status: number | null, providerRequestId: string | null = null) {
    super("auth_email_delivery_failed");
    this.name = "AuthEmailDeliveryError";
    this.providerRequestId = providerRequestId;
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function callHook<T>(callback: ((value: T) => Promise<void> | void) | undefined, value: T): Promise<void> {
  if (!callback) return;
  try {
    await callback(value);
  } catch {
    // Observability must not change authentication delivery behavior.
  }
}

async function deliverWithResend(
  request: typeof fetch,
  apiKey: string,
  from: string,
  email: RenderedEmail,
  metadata: AuthEmailDeliveryMetadata,
  timeoutMs: number,
): Promise<AuthEmailDeliveryReceipt> {
  let response: Response;
  try {
    response = await request(RESEND_ENDPOINT, {
      body: JSON.stringify({
        from,
        html: email.html,
        subject: email.subject,
        text: email.text,
        to: [email.to],
      }),
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new AuthEmailDeliveryError(null);
  }
  const providerRequestId = response.headers.get("x-request-id");
  if (!response.ok) throw new AuthEmailDeliveryError(response.status, providerRequestId);
  const payload: unknown = await response.json().catch(() => null);
  const messageId = isRecord(payload) && typeof payload.id === "string" ? payload.id : null;
  return { ...metadata, messageId, providerRequestId };
}

function createResendSender<T extends { locale?: AuthEmailLocale }>(
  options: ResendDeliveryOptions,
  renderer: (input: T) => RenderedEmail,
) {
  const apiKey = requiredText(options.apiKey, "auth_email_api_key_invalid");
  const from = requiredText(options.from, "auth_email_from_invalid");
  const request = options.fetch ?? fetch;
  const timeoutMs = positiveTimeout(options.timeoutMs);

  return async (input: T): Promise<AuthEmailDeliveryReceipt> => {
    const email = renderer(input);
    const metadata: AuthEmailDeliveryMetadata = {
      locale: resolveLocale(input.locale),
      provider: "resend",
      recipient: normalizeEmail(email.to),
    };
    await callHook(options.hooks?.onAttempt, metadata);
    try {
      const receipt = await deliverWithResend(request, apiKey, from, email, metadata, timeoutMs);
      await callHook(options.hooks?.onDelivered, receipt);
      return receipt;
    } catch (error) {
      const deliveryError = error instanceof AuthEmailDeliveryError ? error : new AuthEmailDeliveryError(null);
      await callHook(options.hooks?.onFailed, {
        ...metadata,
        providerRequestId: deliveryError.providerRequestId,
        status: deliveryError.status,
      });
      throw deliveryError;
    }
  };
}

export function createResendLoginCodeSender(options: ResendLoginCodeEmailOptions) {
  return createResendSender<LoginCodeEmailInput>(options, options.renderEmail ?? renderLoginCodeEmail);
}

/** Sends the link from the `magicLink.sendMagicLink` callback in `@santi020k/auth-cloudflare`. */
export function createResendMagicLinkSender(options: ResendMagicLinkEmailOptions) {
  return createResendSender<MagicLinkEmailInput>(options, options.renderEmail ?? renderMagicLinkEmail);
}

export interface DevelopmentAuthEmail extends RenderedEmail {
  createdAt: string;
}

export interface DevelopmentAuthEmailMailbox {
  clear(): void;
  readonly messages: readonly DevelopmentAuthEmail[];
  send(input: LoginCodeEmailInput): Promise<AuthEmailDeliveryReceipt>;
  sendMagicLink(input: MagicLinkEmailInput): Promise<AuthEmailDeliveryReceipt>;
}

export interface DevelopmentAuthEmailMailboxOptions {
  enabled: boolean;
  hooks?: AuthEmailDeliveryHooks;
  origin: string;
  renderEmail?: LoginCodeEmailRenderer;
}

function assertLocalDevelopmentOrigin(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("auth_email_dev_mailbox_origin_invalid");
  }
  if (
    !LOCAL_HOSTS.has(url.hostname) ||
    url.username ||
    url.password ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("auth_email_dev_mailbox_origin_invalid");
  }
}

/** In-memory mailbox that can reveal login codes only after an explicit localhost-only opt-in. */
export function createDevelopmentAuthEmailMailbox(
  options: DevelopmentAuthEmailMailboxOptions,
): DevelopmentAuthEmailMailbox {
  if (!options.enabled) throw new Error("auth_email_dev_mailbox_disabled");
  assertLocalDevelopmentOrigin(options.origin);
  const renderer = options.renderEmail ?? renderLoginCodeEmail;
  const stored: DevelopmentAuthEmail[] = [];
  async function store(email: RenderedEmail, locale: AuthEmailLocale | undefined): Promise<AuthEmailDeliveryReceipt> {
    const metadata: AuthEmailDeliveryMetadata = {
      locale: resolveLocale(locale),
      provider: "development-mailbox",
      recipient: normalizeEmail(email.to),
    };
    await callHook(options.hooks?.onAttempt, metadata);
    stored.push({ ...email, createdAt: new Date().toISOString() });
    const receipt = { ...metadata, messageId: null, providerRequestId: null };
    await callHook(options.hooks?.onDelivered, receipt);
    return receipt;
  }
  return {
    clear: () => {
      stored.length = 0;
    },
    get messages() {
      return stored.map((message) => ({ ...message }));
    },
    send: async (input) => store(renderer(input), input.locale),
    sendMagicLink: async (input) => store(renderMagicLinkEmail(input), input.locale),
  };
}
