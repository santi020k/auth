export function errorResponse(status: 401 | 403, code: string): Response {
  return Response.json(
    { code, message: code },
    {
      headers: { "Cache-Control": "no-store" },
      status,
    },
  );
}

export function genericEmailResponse(): Response {
  return Response.json(
    { success: true },
    {
      headers: { "Cache-Control": "no-store" },
      status: 200,
    },
  );
}

/**
 * Better Auth's own answer to a wrong email code. Every failed email-code sign-in returns it, so an
 * unapproved address, a wrong, expired, or exhausted code, and Better Auth's own sign-in limit look the same.
 * The per-IP pre-authentication limit runs before the address is read and keeps its 429.
 */
export function invalidSignInCodeResponse(): Response {
  return Response.json(
    { code: "INVALID_OTP", message: "Invalid OTP" },
    {
      headers: { "Cache-Control": "no-store" },
      status: 400,
    },
  );
}

export function invalidMagicLinkResponse(): Response {
  return Response.json(
    { code: "INVALID_MAGIC_LINK", message: "This sign-in link is invalid or has expired" },
    { headers: { "Cache-Control": "no-store" }, status: 400 },
  );
}

export function bodyTooLargeResponse(): Response {
  return Response.json(
    { code: "request_body_too_large", message: "request_body_too_large" },
    { headers: { "Cache-Control": "no-store" }, status: 413 },
  );
}
