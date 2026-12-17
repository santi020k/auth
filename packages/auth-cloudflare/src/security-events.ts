import type { AuthAgentSecurityEvent } from "./agent-events.js";

/** What `emergencyLockout` removed. */
export interface LockoutResult {
  removedPasskeys: number;
  removedProviderAccounts: number;
  revokedSessions: number;
}

/**
 * Observability hook for security-relevant occurrences. Consumers own
 * storage and alerting; this package only reports what happened. A listener
 * that throws never breaks the authentication flow — the failure is
 * swallowed after the listener runs.
 */
export type AuthSecurityEvent =
  | AuthAgentSecurityEvent
  | { email: string; path: string; type: "credentials_rejected" }
  | { email: string; type: "email_otp_delivery_failed" }
  | { email: string; type: "email_otp_delivery_suppressed" }
  | { type: "email_otp_issuance_failed" }
  | { email: string; type: "email_otp_request_throttled" }
  | { email: string; type: "email_otp_requested" }
  | { type: "email_otp_verification_error" }
  | { email: string; type: "email_otp_verification_throttled" }
  | { email: string; type: "magic_link_delivery_failed" }
  | { email: string; type: "magic_link_delivery_suppressed" }
  | { type: "magic_link_issuance_failed" }
  | { email: string; type: "magic_link_request_throttled" }
  | { email: string; type: "magic_link_requested" }
  | { type: "magic_link_verification_error" }
  | { passkeyId: string; type: "passkey_registered"; userId: string }
  | { passkeyId: string; type: "passkey_removed"; userId: string }
  | { providerId: string; type: "provider_account_linked"; userId: string }
  | { providerId: string; type: "provider_account_unlinked"; userId: string }
  | (LockoutResult & { type: "emergency_lockout"; userId: string })
  | { origin: string | null; path: string; type: "request_origin_rejected" }
  | { path: string; type: "request_rate_limited" }
  | { sessionId: string; type: "session_created"; userId: string }
  | { sessionId: string; type: "session_revoked"; userId: string }
  | { revokedSessions: number; type: "sessions_revoked_all"; userId: string };

export type AuthSecurityEventListener = (event: AuthSecurityEvent) => Promise<void> | void;

export async function emitSecurityEvent(
  listener: AuthSecurityEventListener | undefined,
  event: AuthSecurityEvent,
): Promise<void> {
  if (!listener) return;
  try {
    await listener(event);
  } catch {
    // Consumer observability hooks must never break the authentication flow.
  }
}
