import { passkey } from "@better-auth/passkey";
import { APIError, betterAuth } from "better-auth";
import { makeSignature } from "better-auth/crypto";
import { bearer, captcha, emailOTP, genericOAuth, magicLink as magicLinkPlugin } from "better-auth/plugins";

import { configureAgentAccess, prepareAgentRequest } from "./agent.js";
import type { AuthAgentSecurityEvent } from "./agent-events.js";
import { createNativeSessionTransport } from "./native-session.js";
import { isPasskeyAuthenticationUserVerified, isPasskeyRegistrationUserVerified } from "./passkey-verification.js";
import {
  normalizeAuthEmail,
  positiveInteger,
  requireDate,
  resolveAuthPolicy,
  resolveAuthSecrets,
  resolveOwnerAuthPolicy,
  resolveRateLimit,
  resolveTurnstileOptions,
} from "./policy.js";
import { consumeAddressCount, pruneAuthRateLimits } from "./rate-limit.js";
import {
  boundedRequest,
  bufferedRequest,
  EMAIL_OTP_SEND_PATH,
  EMAIL_OTP_SIGN_IN_PATH,
  enforceAuthRequest,
  isNativeAuthRequest,
  isPostTo,
  isRecord,
  requestEmail,
  requestField,
  SAFE_METHODS,
  sessionRequest,
  shapeSessionTransport,
  withCors,
} from "./request-boundary.js";
import {
  bodyTooLargeResponse,
  errorResponse,
  genericEmailResponse,
  invalidMagicLinkResponse,
  invalidSignInCodeResponse,
} from "./responses.js";
import { type AuthSecurityEvent, emitSecurityEvent } from "./security-events.js";
import {
  authorizePasskeyCredential,
  authorizeUserId,
  isUnauthorizedSessionRequest,
  listAuthSessionsForUser,
  lockOutUser,
  revokeAllAuthSessionsForUser,
  revokeAuthSessionForUser,
} from "./sessions.js";
import {
  hasIdToken,
  MAGIC_LINK_SEND_PATH,
  MAGIC_LINK_VERIFY_PATH,
  magicLinkEmail,
  magicLinkSendRequest,
  magicLinkVerifyRequest,
  PROVIDER_CALLBACK_PREFIX,
  providerFormPost,
  resolveMagicLink,
  resolveOidcProviders,
  SOCIAL_SIGN_IN_PATH,
  usesOidcProvider,
} from "./sign-in-methods.js";
import type {
  AuthEmailOtpRateLimit,
  AuthInstance,
  AuthPolicy,
  AuthRuntimeOptions,
  AuthSessionIdentity,
  AuthSessionSummary,
  BaseAuthPolicyOptions,
  MultiUserAuthInstance,
  MultiUserAuthOptions,
  OwnerAuthInstance,
  OwnerAuthOptions,
} from "./types.js";

export type { AuthAgentAccess, AuthAgentConsent, AuthAgentOptions, AuthAgentPrincipal } from "./agent.js";
export type { AuthAgentAction, AuthAgentActionApprovals } from "./agent-approvals.js";
export type { AuthAgentConnection } from "./agent-connections.js";
export type { AuthAgentSecurityEvent } from "./agent-events.js";
export {
  isRecentAuthentication,
  normalizeAuthEmail,
  resolveMultiUserAuthPolicy,
  resolveOwnerAuthPolicy,
} from "./policy.js";
export {
  isNativeAuthRequest,
  NATIVE_AUTH_CLIENT_HEADER,
  NATIVE_AUTH_CLIENT_VALUE,
  NATIVE_AUTH_TOKEN_HEADER,
} from "./request-boundary.js";
export type { AuthSecurityEvent, AuthSecurityEventListener } from "./security-events.js";
export type { AuthMagicLinkEmail, AuthMagicLinkOptions, AuthOidcProvider } from "./sign-in-methods.js";
export type { AuthTableNames } from "./tables.js";
export type {
  AuthEmail,
  AuthEmailOtpRateLimit,
  AuthPolicy,
  AuthSessionIdentity,
  AuthSessionSummary,
  AuthTurnstileOptions,
  AuthVersionedSecret,
  MultiUserAuthInstance,
  MultiUserAuthOptions,
  MultiUserAuthPolicyOptions,
  OwnerAuthInstance,
  OwnerAuthOptions,
  OwnerAuthPolicy,
  OwnerAuthPolicyOptions,
} from "./types.js";

const DEFAULT_SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60;
/** How recent a sign-in must be to add a passkey or unlink a provider. */
const DEFAULT_SESSION_FRESH_AGE_SECONDS = 15 * 60;

const PASSKEY_REGISTRATION_PATH = "/passkey/verify-registration";
const PASSKEY_REMOVAL_PATH = "/passkey/delete-passkey";
/**
 * Email-OTP routes this policy never uses: passwords are disabled and email changes are not offered. Each
 * one would otherwise answer an approved address from Better Auth and an unapproved one from the
 * pre-check, which tells a caller which addresses have accounts.
 */
const UNUSED_EMAIL_OTP_PATHS = [
  "/email-otp/check-verification-otp",
  "/email-otp/verify-email",
  "/email-otp/request-password-reset",
  "/forget-password/email-otp",
  "/email-otp/reset-password",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
] as const;

function deferLifecycleTask(task: () => Promise<void>): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  }).then(task);
}

// Only registered routes the policy uses can reach either database-backed rate limiter.
function registeredAuthPaths(
  basePath: string,
  endpoints: { path?: string | undefined }[],
  providerIds: ReadonlySet<string>,
): Set<string> {
  const unused = new Set<string>(UNUSED_EMAIL_OTP_PATHS);
  const paths = new Set<string>();
  for (const { path } of endpoints) {
    if (path && !path.includes(":") && !unused.has(path)) paths.add(basePath + path);
  }
  for (const provider of providerIds) paths.add(basePath + PROVIDER_CALLBACK_PREFIX + provider);
  return paths;
}

function createConfiguredAuth<TPolicy extends AuthPolicy>(
  options: BaseAuthPolicyOptions & AuthRuntimeOptions,
  policy: TPolicy,
  authorizeEmail: (email: string) => boolean | Promise<boolean>,
  invalidCredentialsCode: string,
): AuthInstance<TPolicy> {
  const sessionExpiresIn = positiveInteger(
    options.sessionExpiresIn,
    DEFAULT_SESSION_LIFETIME_SECONDS,
    "auth_session_lifetime_invalid",
  );
  const sessionUpdateAge = positiveInteger(
    options.sessionUpdateAge,
    DEFAULT_SESSION_UPDATE_AGE_SECONDS,
    "auth_session_update_age_invalid",
  );
  const sessionFreshAge = positiveInteger(
    options.sessionFreshAge,
    DEFAULT_SESSION_FRESH_AGE_SECONDS,
    "auth_session_fresh_age_invalid",
  );
  const emailAddressRateLimit = resolveRateLimit(
    options.emailAddressRateLimit,
    { max: 5, window: 60 * 60 },
    "auth_email_address_rate_limit_invalid",
  );
  const emailOtpAttemptLimit = resolveRateLimit(
    options.emailOtpAttemptLimit,
    { max: 10, window: 60 * 60 },
    "auth_email_otp_attempt_limit_invalid",
  );

  const magicLink = options.magicLink ? resolveMagicLink(options.magicLink, policy.origin) : null;
  const emailEndpoints = [EMAIL_OTP_SEND_PATH, ...(magicLink ? [MAGIC_LINK_SEND_PATH] : [])];
  const turnstile = options.turnstile ? resolveTurnstileOptions(options.turnstile, policy, emailEndpoints) : null;
  const socialProviderIds = Object.keys(options.socialProviders ?? {});
  const oidcProviders = resolveOidcProviders(options.oidcProviders, socialProviderIds);
  const oidcProviderIds = new Set(oidcProviders.map(({ providerId }) => providerId));
  const providerIds = new Set([...socialProviderIds, ...oidcProviderIds]);

  const { currentSecret, retainedSecrets } = resolveAuthSecrets(options);
  const nativeTransport = createNativeSessionTransport(currentSecret, retainedSecrets);
  const agentApp = {
    ...policy,
    database: options.database,
    report: (event: AuthAgentSecurityEvent) => emitSecurityEvent(options.onSecurityEvent, event),
    userTable: policy.tableNames.user,
  };
  const agent = options.agentAccess
    ? configureAgentAccess(options.agentAccess, agentApp, (email) => authorizeEmail(normalizeAuthEmail(email)))
    : undefined;

  const createMagicLinkPlugin = (link: ReturnType<typeof resolveMagicLink>) =>
    magicLinkPlugin({
      expiresIn: link.expiresIn,
      rateLimit: policy.emailOtpRateLimit,
      sendMagicLink: async ({ email, token }) => {
        const normalizedEmail = normalizeAuthEmail(email);
        const event = { email: normalizedEmail, type: "magic_link_requested" } as const;
        await emitSecurityEvent(options.onSecurityEvent, event);
        try {
          await link.send(magicLinkEmail(link, normalizedEmail, token));
        } catch {
          await emitSecurityEvent(options.onSecurityEvent, { ...event, type: "magic_link_delivery_failed" });
        }
      },
      storeToken: {
        hash: (token) => makeSignature(`santi-auth/magic-link/v1\0${token}`, currentSecret),
        type: "custom-hasher",
      },
    });

  const createInstance = (withOidc: boolean) =>
    betterAuth({
      advanced: {
        cookiePrefix: policy.cookiePrefix,
        ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
        useSecureCookies: policy.secureCookies,
      },
      appName: options.appName.trim(),
      basePath: policy.basePath,
      baseURL: policy.baseURL,
      database: options.database,
      databaseHooks: {
        account: {
          create: {
            after: async ({ providerId, userId }) => {
              await emitSecurityEvent(options.onSecurityEvent, { providerId, type: "provider_account_linked", userId });
            },
          },
          delete: {
            after: async ({ providerId, userId }) => {
              await emitSecurityEvent(options.onSecurityEvent, {
                providerId,
                type: "provider_account_unlinked",
                userId,
              });
            },
          },
        },
        session: {
          create: {
            before: async (session) => {
              if (!(await authorizeUserId(options.database, policy.tableNames.user, session.userId, authorizeEmail))) {
                throw new APIError("UNAUTHORIZED", { message: invalidCredentialsCode });
              }
            },
            after: async (session) => {
              await emitSecurityEvent(options.onSecurityEvent, {
                sessionId: session.id,
                type: "session_created",
                userId: session.userId,
              });
            },
          },
        },
        user: {
          create: {
            before: async (user) => authorizeEmail(normalizeAuthEmail(user.email)),
          },
          update: {
            before: async (user) => typeof user.email !== "string" || authorizeEmail(normalizeAuthEmail(user.email)),
          },
        },
      },
      account: {
        // The email code always remains available, so removing the last provider cannot lock the user out.
        accountLinking: { allowUnlinkingAll: true },
        modelName: policy.tableNames.account,
      },
      emailAndPassword: { enabled: false },
      plugins: [
        emailOTP({
          allowedAttempts: 5,
          disableSignUp: false,
          expiresIn: 10 * 60,
          otpLength: 6,
          rateLimit: policy.emailOtpRateLimit,
          // Only the send route reaches delivery, and the handler runs that route after responding,
          // so delivery finishes inside the same background task.
          sendVerificationOTP: async ({ email, otp, type }) => {
            const normalizedEmail = normalizeAuthEmail(email);
            if (type !== "sign-in" || !(await authorizeEmail(normalizedEmail))) return;
            await emitSecurityEvent(options.onSecurityEvent, { email: normalizedEmail, type: "email_otp_requested" });
            try {
              await options.sendVerificationOTP({ email: normalizedEmail, otp });
            } catch {
              await emitSecurityEvent(options.onSecurityEvent, {
                email: normalizedEmail,
                type: "email_otp_delivery_failed",
              });
            }
          },
          storeOTP: { hash: (otp) => makeSignature(`santi-auth/email-otp/v1\0${otp}`, currentSecret) },
        }),
        passkey({
          advanced: { webAuthnChallengeCookie: `${policy.cookiePrefix}-passkey` },
          authentication: {
            afterVerification: async ({ clientData, verification }) => {
              if (!isPasskeyAuthenticationUserVerified(verification)) {
                throw new APIError("UNAUTHORIZED", { message: invalidCredentialsCode });
              }
              if (
                !(await authorizePasskeyCredential(
                  options.database,
                  policy.tableNames.passkey,
                  policy.tableNames.user,
                  clientData.id,
                  authorizeEmail,
                ))
              ) {
                throw new APIError("UNAUTHORIZED", { message: invalidCredentialsCode });
              }
            },
          },
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          origin: policy.origin,
          registration: {
            afterVerification: ({ verification }) => {
              if (!isPasskeyRegistrationUserVerified(verification)) {
                throw new APIError("UNAUTHORIZED", { message: invalidCredentialsCode });
              }
            },
          },
          rpID: policy.relyingPartyId,
          rpName: options.appName.trim(),
          schema: { passkey: { modelName: policy.tableNames.passkey } },
        }),
        ...(magicLink ? [createMagicLinkPlugin(magicLink)] : []),
        ...(withOidc ? [genericOAuth({ config: oidcProviders })] : []),
        ...(agent ? [agent.plugin] : []),
        ...(turnstile ? [captcha(turnstile)] : []),
        ...(policy.nativeClients ? [bearer({ requireSignature: true })] : []),
      ],
      rateLimit: {
        enabled: true,
        max: 100,
        modelName: policy.tableNames.rateLimit,
        storage: "database",
        window: 60,
      },
      secret: options.secrets === undefined ? options.secret : options.legacySecret,
      secrets: options.secrets,
      ...(options.socialProviders ? { socialProviders: options.socialProviders } : {}),
      session: {
        expiresIn: sessionExpiresIn,
        freshAge: sessionFreshAge,
        modelName: policy.tableNames.session,
        updateAge: sessionUpdateAge,
      },
      trustedOrigins: [policy.origin],
      user: {
        modelName: policy.tableNames.user,
        validateUserInfo: async ({ source, user }) => {
          if (typeof user.email !== "string") return { error: invalidCredentialsCode };
          const email = normalizeAuthEmail(user.email);
          // An address the provider has not verified proves nothing about who owns it.
          const unverified = source.method === "oauth" && user.emailVerified !== true;
          if (!unverified && (await authorizeEmail(email))) return;
          await emitSecurityEvent(options.onSecurityEvent, {
            email,
            path: source.method,
            type: "credentials_rejected",
          });
          return { error: unverified ? "provider_email_not_verified" : invalidCredentialsCode };
        },
      },
      verification: { modelName: policy.tableNames.verification },
    });

  const auth = createInstance(false);
  // Better Auth runs OIDC discovery while it starts. A separate instance, started by the first request for one of these
  // providers, keeps every other sign-in method working when an identity provider is slow or down.
  let oidcAuth: ReturnType<typeof createInstance> | undefined;
  async function protocolHandler(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname.slice(policy.basePath.length);
    if (!(await usesOidcProvider(request, path, oidcProviderIds))) return auth.handler(request);
    oidcAuth ??= createInstance(true);
    return oidcAuth.handler(request);
  }

  const knownPaths = registeredAuthPaths(policy.basePath, Object.values(auth.api), providerIds);
  const agentAccess = agent?.access(auth);

  // Counter rows hold a keyed digest of the address, never the address itself.
  async function addressKey(kind: "email-attempt" | "email-send", email: string): Promise<string> {
    return `${kind}:${await makeSignature(`santi-auth/${kind}/v1\0${email}`, currentSecret)}`;
  }

  async function withinAddressLimit(key: string, limit: AuthEmailOtpRateLimit): Promise<boolean> {
    const count = await consumeAddressCount(options.database, policy.tableNames.rateLimit, key, limit.window);
    return count <= limit.max;
  }

  async function clearAddressCount(key: string): Promise<void> {
    await options.database.prepare(`DELETE FROM "${policy.tableNames.rateLimit}" WHERE "key" = ?`).bind(key).run();
  }

  function failedVerification(response: Response): Response {
    if (response.status >= 500) {
      const event: AuthSecurityEvent = { type: "email_otp_verification_error" };
      options.waitUntil(deferLifecycleTask(() => emitSecurityEvent(options.onSecurityEvent, event)));
    }
    void response.body?.cancel().catch(() => undefined);
    return invalidSignInCodeResponse();
  }

  async function verifyMagicLink(request: Request): Promise<Response> {
    const verification = await magicLinkVerifyRequest(request);
    if (!verification) return invalidMagicLinkResponse();
    const response = await auth.handler(verification);
    void response.body?.cancel().catch(() => undefined);
    if (response.ok) {
      const headers = new Headers({ "Cache-Control": "no-store" });
      for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie);
      return Response.json({ success: true }, { headers });
    }
    if (response.status >= 500) {
      const event: AuthSecurityEvent = { type: "magic_link_verification_error" };
      options.waitUntil(deferLifecycleTask(() => emitSecurityEvent(options.onSecurityEvent, event)));
    }
    return invalidMagicLinkResponse();
  }

  // Throws when the code or link could not be issued, so the caller reports it without any detail.
  async function issueEmailCredential(request: Request, sendsLink: boolean): Promise<void> {
    const email = await requestEmail(request);
    if (!email) return;
    if (!(await authorizeEmail(email))) {
      await emitSecurityEvent(options.onSecurityEvent, {
        email,
        type: sendsLink ? "magic_link_delivery_suppressed" : "email_otp_delivery_suppressed",
      });
      return;
    }
    // The public answer stays the same, so only this event shows that no email was sent.
    const throttled = {
      email,
      type: sendsLink ? "magic_link_request_throttled" : "email_otp_request_throttled",
    } as const;
    // Per-IP limits cannot stop a caller with many addresses. This one caps the emails, and therefore the fresh codes
    // to guess, that one address receives. Codes and links share it.
    if (!(await withinAddressLimit(await addressKey("email-send", email), emailAddressRateLimit))) {
      await emitSecurityEvent(options.onSecurityEvent, throttled);
      return;
    }
    const response = await auth.handler(
      await sessionRequest(policy, sendsLink ? magicLinkSendRequest(request, email) : request, nativeTransport),
    );
    void response.body?.cancel().catch(() => undefined);
    if (response.status === 429) {
      await emitSecurityEvent(options.onSecurityEvent, throttled);
      return;
    }
    if (response.status >= 500) throw new Error("auth_email_credential_issuance_failed");
  }

  async function codeRequest(incoming: Request): Promise<Response> {
    const sendsLink = isPostTo(policy, incoming, MAGIC_LINK_SEND_PATH);
    // Finish reading the body while the Worker still owns it. Both admission paths do the same
    // work before the response, even when the consumer checks membership in a remote database.
    const request = await bufferedRequest(incoming);
    options.waitUntil(
      deferLifecycleTask(async () => {
        try {
          await issueEmailCredential(request, sendsLink);
          return;
        } catch {
          // Never forward a provider error, request body, or code to the listener.
        }
        await emitSecurityEvent(options.onSecurityEvent, {
          type: sendsLink ? "magic_link_issuance_failed" : "email_otp_issuance_failed",
        });
      }),
    );
    return genericEmailResponse();
  }
  function prepareRequest(incoming: Request): ReturnType<typeof prepareAgentRequest> {
    const { pathname } = new URL(incoming.url);
    const formPost = providerFormPost(incoming, pathname.slice(policy.basePath.length), providerIds);
    let prepared: ReturnType<typeof prepareAgentRequest> = {
      allowMissingOrigin: formPost !== null,
      request: formPost ?? incoming,
    };
    if (agent && !formPost) prepared = prepareAgentRequest(incoming, policy.basePath);
    if (prepared instanceof Response) return prepared;
    // Opening a URL must never use up a link, so only the confirmation page's POST can verify one.
    const method = incoming.method.toUpperCase();
    const opensLink =
      pathname === policy.basePath + MAGIC_LINK_VERIFY_PATH && method !== "OPTIONS" && SAFE_METHODS.has(method);
    return opensLink || !knownPaths.has(pathname) ? new Response(null, { status: 404 }) : prepared;
  }

  /** Every email-code sign-in counts against its address, approved or not, so the limit reveals nothing. */
  async function codeSignIn(request: Request): Promise<Response> {
    const email = await requestEmail(request);
    const key = email ? await addressKey("email-attempt", email) : null;
    if (email && key && !(await withinAddressLimit(key, emailOtpAttemptLimit))) {
      const event: AuthSecurityEvent = { email, type: "email_otp_verification_throttled" };
      options.waitUntil(deferLifecycleTask(() => emitSecurityEvent(options.onSecurityEvent, event)));
      return invalidSignInCodeResponse();
    }
    const response = await protocolHandler(request);
    if (!response.ok) return failedVerification(response);
    if (key) await clearAddressCount(key);
    return shapeSessionTransport(policy, request, response, nativeTransport);
  }

  /** The passkey a removal request names, read before Better Auth consumes the body. */
  function removedPasskeyId(request: Request): Promise<string | null> {
    return isPostTo(policy, request, PASSKEY_REMOVAL_PATH) ? requestField(request, "id") : Promise.resolve(null);
  }

  /** Passkeys outlive sessions, so every change is reported for the owner to review. */
  async function reportPasskeyChange(
    request: Request,
    response: Response,
    removedId: string | null,
    userId: string | undefined,
  ): Promise<void> {
    if (removedId && userId) {
      await emitSecurityEvent(options.onSecurityEvent, { passkeyId: removedId, type: "passkey_removed", userId });
      return;
    }
    if (!isPostTo(policy, request, PASSKEY_REGISTRATION_PATH)) return;
    const passkey: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if (isRecord(passkey) && typeof passkey.id === "string" && typeof passkey.userId === "string") {
      await emitSecurityEvent(options.onSecurityEvent, {
        passkeyId: passkey.id,
        type: "passkey_registered",
        userId: passkey.userId,
      });
    }
  }

  async function admittedResponse(request: Request): Promise<Response> {
    if (
      isNativeAuthRequest(policy, request) &&
      isPostTo(policy, request, SOCIAL_SIGN_IN_PATH) &&
      !(await hasIdToken(request))
    ) {
      return errorResponse(403, "native_id_token_required");
    }
    const currentSession = await auth.api.getSession({
      headers: request.headers,
      query: { disableCookieCache: true, disableRefresh: true },
    });
    if (await isUnauthorizedSessionRequest(policy, authorizeEmail, request, currentSession)) {
      return withCors(policy, request, errorResponse(401, invalidCredentialsCode));
    }
    if (isPostTo(policy, request, MAGIC_LINK_VERIFY_PATH)) {
      return withCors(policy, request, await verifyMagicLink(request));
    }
    if (isPostTo(policy, request, EMAIL_OTP_SIGN_IN_PATH)) {
      return withCors(policy, request, await codeSignIn(request));
    }
    const removedId = await removedPasskeyId(request);
    const response = await protocolHandler(request);
    if (response.ok) await reportPasskeyChange(request, response, removedId, currentSession?.user.id);
    const shaped = await shapeSessionTransport(policy, request, response, nativeTransport);
    return withCors(policy, request, shaped);
  }

  return {
    ...(agentAccess ? { agentAccess } : {}),
    emergencyLockout: async (userId: string): Promise<number> => {
      const result = await lockOutUser(
        options.database,
        policy.tableNames,
        userId,
        agent?.disconnectStatements(userId),
      );
      await emitSecurityEvent(options.onSecurityEvent, { ...result, type: "emergency_lockout", userId });
      return result.revokedSessions;
    },
    handler: async (incoming: Request): Promise<Response> => {
      const prepared = prepareRequest(incoming);
      if (prepared instanceof Response) return prepared;
      const incomingRequest = await boundedRequest(prepared.request);
      if (!incomingRequest) return withCors(policy, prepared.request, bodyTooLargeResponse());
      const rejection = await enforceAuthRequest(policy, authorizeEmail, invalidCredentialsCode, incomingRequest, {
        allowMissingOrigin: prepared.allowMissingOrigin,
        codeRequest,
        database: options.database,
        defer: (task) => {
          options.waitUntil(task);
        },
        emit: options.onSecurityEvent,
        signInReachesProtocol: true,
      });
      if (rejection) return withCors(policy, incomingRequest, rejection);
      const request = prepared.allowMissingOrigin
        ? incomingRequest
        : await sessionRequest(policy, incomingRequest, nativeTransport);
      return admittedResponse(request);
    },
    listSessions: (userId: string): Promise<AuthSessionSummary[]> =>
      listAuthSessionsForUser(options.database, policy.tableNames.session, userId),
    policy,
    pruneRateLimits: (pruneOptions) => pruneAuthRateLimits(options.database, policy.tableNames.rateLimit, pruneOptions),
    resolveSession: async (incoming: Headers): Promise<AuthSessionIdentity | null> => {
      const headers =
        policy.nativeClients && incoming.has("Authorization")
          ? await nativeTransport.headers(incoming, "preserve")
          : incoming;
      const session = await auth.api.getSession({
        headers,
        query: { disableCookieCache: true, disableRefresh: true },
      });
      if (!session) return null;
      const email = normalizeAuthEmail(session.user.email);
      if (!(await authorizeEmail(email))) return null;
      return {
        authenticatedAt: requireDate(session.session.createdAt, "auth_session_created_at_invalid"),
        email,
        expiresAt: requireDate(session.session.expiresAt, "auth_session_expires_at_invalid"),
        sessionId: session.session.id,
        userId: session.user.id,
      };
    },
    revokeAllSessions: async (userId: string): Promise<number> => {
      const revokedSessions = await revokeAllAuthSessionsForUser(options.database, policy.tableNames.session, userId);
      if (revokedSessions > 0) {
        await emitSecurityEvent(options.onSecurityEvent, { revokedSessions, type: "sessions_revoked_all", userId });
      }
      return revokedSessions;
    },
    revokeSession: async (userId: string, sessionId: string): Promise<boolean> => {
      const revoked = await revokeAuthSessionForUser(options.database, policy.tableNames.session, userId, sessionId);
      if (revoked) {
        await emitSecurityEvent(options.onSecurityEvent, { sessionId, type: "session_revoked", userId });
      }
      return revoked;
    },
  };
}

export function createMultiUserAuth(options: MultiUserAuthOptions): MultiUserAuthInstance {
  const policy = resolveAuthPolicy(options);
  return createConfiguredAuth(options, policy, (email) => options.authorizeEmail(email), "invalid_credentials");
}

export function createOwnerAuth(options: OwnerAuthOptions): OwnerAuthInstance {
  const policy = resolveOwnerAuthPolicy(options);
  return createConfiguredAuth(options, policy, (email) => email === policy.ownerEmail, "invalid_owner_credentials");
}
